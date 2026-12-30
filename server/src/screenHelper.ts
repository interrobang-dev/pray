import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { OpenTarget, Point, RawInput, Region, Size, StartApp } from './screenAction.js'

/**
 * 화면 찍기·입력 넣기를 하는 Windows PowerShell 5.1 도우미 (조작 하나 동안만, 연속 화면용은 보는 동안만 떠 있다). 의존성 없이 user32 SendInput·GDI 를 쓰려고
 * Add-Type 으로 작은 C# 을 컴파일하고 그 안에서 stdin 한 줄 = 요청, stdout 한 줄 = 응답을 돈다. stdin 이 닫히면(서버가 죽어도) 끝난다.
 *
 * 요청 `<번호> pos` · `<번호> live <가로> <세로> <품질> <아는 해시 또는 ->` · `<번호> shot <가로> <세로> [<영역 x> <영역 y> <영역 가로> <영역 세로>]` · `<번호> probe` · `<번호> input <화면 가로> <화면 세로> <입력;입력;…>`(m,x,y · b,flags,data · k,vk,scan,flags)
 *   · `<번호> apps` · `<번호> open app|url <AppID 또는 주소 base64>`
 * 응답 `<번호> ok <커서 x> <커서 y> <화면 가로> <화면 세로> <창 제목 base64 또는 -> [<JPEG base64 · probe 의 해시 · live 의 `해시` 또는 `해시:JPEG base64`(아는 해시와 다를 때) · 앱 목록 base64(이름·AppID 를 \0 으로 이음)>]` · `<번호> err <이유 base64>`
 */

export interface ScreenPosition {
  cursor: Point
  /** 주 모니터 실제 픽셀 (DPI 배율과 상관없이) */
  screen: Size
  /** 활성 창 제목 */
  title: string
}

/** 화면·입력을 다루는 쪽. 시험은 가짜로 바꿔 끼운다 */
export interface ScreenDriver {
  position(): Promise<ScreenPosition>
  /** 주 모니터(또는 그 안의 실제 픽셀 영역)를 그 크기로 줄인 JPEG (base64) */
  shot(size: Size, region?: Region): Promise<ScreenPosition & { data: string }>
  /** 작게 줄인 주 모니터의 해시. 화면이 그대로인지 비교하는 데만 쓴다 */
  probe(): Promise<ScreenPosition & { digest: string }>
  /** 한 묶음을 끊기지 않게 넣는다. 화면 크기가 screen 과 다르면 넣지 않고 던진다 */
  input(inputs: RawInput[], screen: Size): Promise<ScreenPosition>
  /** 시작 메뉴 앱 목록 (Get-StartApps) */
  apps(): Promise<StartApp[]>
  /** 앱(목록의 AppID)이나 http(s) 주소를 연다. 창이 뜨기를 기다리지 않는다 */
  open(target: OpenTarget): Promise<ScreenPosition>
  close(): void
}

/** 연속 화면(screenLive.ts)이 쓰는 쪽 */
export interface LiveDriver {
  position(): Promise<ScreenPosition>
  /** 주 모니터를 그 크기로 줄인 그림의 해시와 JPEG(base64). 해시가 knownTag 와 같으면 data 는 null */
  live(size: Size, quality: number, knownTag: string | null): Promise<ScreenPosition & { tag: string; data: string | null }>
  /** 도우미가 죽어 더 쓸 수 없는지 */
  isGone(): boolean
  close(): void
}

/** 도우미가 요청을 거절함 (화면을 못 찍음·입력이 막힘). 도우미는 살아 있다 */
export class ScreenRequestError extends Error {}
/** 도우미가 죽었거나 답이 없음. 이 도우미는 더 쓸 수 없다 */
export class ScreenHelperGoneError extends Error {}

/** 첫 요청은 PowerShell 시작과 C# 컴파일을 기다린다 */
const FIRST_REQUEST_TIMEOUT_MS = 30_000
const REQUEST_TIMEOUT_MS = 10_000

/** 여는 요청이 끝나기를 기다리는 시간. 관리자 확인 창이 뜨면 사람이 답할 때까지 안 끝나는데, REQUEST_TIMEOUT_MS 를 넘기면 도우미가 죽은 것으로 보아 조작이 끝난다 */
const OPEN_WAIT_MS = 2000

/** powershell 에 소스를 넘기는 환경변수. 명령줄이 아니라서 따옴표를 이스케이프하지 않아도 된다 */
const SOURCE_ENV = 'PRAY_SCREEN_SOURCE'

/**
 * 도우미의 환경변수. 도우미가 연 앱이 물려받으므로 Pray·Claude 가 자식에게 주는 값을 뺀다
 * (설치판 서버의 ELECTRON_RUN_AS_NODE 가 새면 VS Code 같은 Electron 앱이 창 없이 node 로 돈다)
 */
export function helperEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const kept = Object.entries(env).filter(([key]) => !/^(PRAY_|CLAUDE|ELECTRON_|NO_COLOR$)/i.test(key))
  return { ...Object.fromEntries(kept), [SOURCE_ENV]: HELPER_SOURCE }
}

// C# 5 문법만 (PowerShell 5.1 의 Add-Type). DPI 는 스레드 단위로 맞춘다 — powershell.exe 프로세스 값은 이미 정해져 있어 못 바꾼다
const HELPER_SOURCE = `
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Management.Automation;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class PrayScreen {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public int mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] public struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public INPUTUNION u; }

  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
  [DllImport("user32.dll", SetLastError = true)] static extern bool GetCursorPos(out POINT point);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int count);
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint count, INPUT[] inputs, int size);

  static int Int(string text) { return int.Parse(text, CultureInfo.InvariantCulture); }
  static string Base64(string text) { return text.Length == 0 ? "-" : Convert.ToBase64String(Encoding.UTF8.GetBytes(text)); }

  static string Position(int width, int height) {
    POINT cursor;
    if (!GetCursorPos(out cursor)) throw new Exception("GetCursorPos failed (locked or secure screen)");
    StringBuilder title = new StringBuilder(512);
    GetWindowText(GetForegroundWindow(), title, title.Capacity);
    return cursor.X + " " + cursor.Y + " " + width + " " + height + " " + Base64(title.ToString());
  }

  static Bitmap Grab(int x, int y, int width, int height, int shotWidth, int shotHeight, InterpolationMode mode) {
    Bitmap small = new Bitmap(shotWidth, shotHeight, PixelFormat.Format24bppRgb);
    try {
      using (Bitmap full = new Bitmap(width, height, PixelFormat.Format24bppRgb)) {
        using (Graphics g = Graphics.FromImage(full)) g.CopyFromScreen(x, y, 0, 0, new Size(width, height));
        using (Graphics g = Graphics.FromImage(small)) {
          g.InterpolationMode = mode;
          g.PixelOffsetMode = PixelOffsetMode.HighQuality;
          g.DrawImage(full, new Rectangle(0, 0, shotWidth, shotHeight));
        }
      }
      return small;
    }
    catch { small.Dispose(); throw; }
  }

  static string Hash(Bitmap image) {
    BitmapData bits = image.LockBits(new Rectangle(0, 0, image.Width, image.Height), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
    byte[] bytes = new byte[bits.Stride * image.Height];
    Marshal.Copy(bits.Scan0, bytes, 0, bytes.Length);
    image.UnlockBits(bits);
    ulong hash = 14695981039346656037UL;
    foreach (byte value in bytes) hash = unchecked((hash ^ value) * 1099511628211UL);
    return hash.ToString("x16");
  }

  static string Probe(int width, int height) {
    using (Bitmap small = Grab(0, 0, width, height, 320, 180, InterpolationMode.HighQualityBilinear)) return Hash(small);
  }

  static string Jpeg(Bitmap image, long quality) {
    using (MemoryStream stream = new MemoryStream()) {
      ImageCodecInfo jpeg = null;
      foreach (ImageCodecInfo codec in ImageCodecInfo.GetImageEncoders()) if (codec.MimeType == "image/jpeg") jpeg = codec;
      EncoderParameters options = new EncoderParameters(1);
      options.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, quality);
      image.Save(stream, jpeg, options);
      return Convert.ToBase64String(stream.ToArray());
    }
  }

  static string Shot(int x, int y, int width, int height, int shotWidth, int shotHeight) {
    using (Bitmap small = Grab(x, y, width, height, shotWidth, shotHeight, InterpolationMode.HighQualityBicubic)) return Jpeg(small, 85L);
  }

  static string Live(int width, int height, int shotWidth, int shotHeight, int quality, string known) {
    using (Bitmap small = Grab(0, 0, width, height, shotWidth, shotHeight, InterpolationMode.HighQualityBilinear)) {
      string hash = Hash(small);
      return hash == known ? hash : hash + ":" + Jpeg(small, quality);
    }
  }

  static void Send(string list, int width, int height) {
    bool isSwapped = GetSystemMetrics(23) != 0;
    List<INPUT> inputs = new List<INPUT>();
    foreach (string item in list.Split(';')) {
      string[] p = item.Split(',');
      INPUT input = new INPUT();
      if (p[0] == "m") {
        input.type = 0;
        input.u.mi.dx = (int)(((long)Int(p[1]) * 65536 + width - 1) / width);
        input.u.mi.dy = (int)(((long)Int(p[2]) * 65536 + height - 1) / height);
        input.u.mi.dwFlags = 0x8001;
      } else if (p[0] == "b") {
        uint flags = (uint)Int(p[1]);
        if (isSwapped && (flags & 0x1E) != 0) flags = (flags & 0x06) != 0 ? flags << 2 : flags >> 2;
        input.type = 0;
        input.u.mi.dwFlags = flags;
        input.u.mi.mouseData = Int(p[2]);
      } else {
        input.type = 1;
        input.u.ki.wVk = (ushort)Int(p[1]);
        input.u.ki.wScan = (ushort)Int(p[2]);
        input.u.ki.dwFlags = (uint)Int(p[3]);
      }
      inputs.Add(input);
    }
    uint sent = SendInput((uint)inputs.Count, inputs.ToArray(), Marshal.SizeOf(typeof(INPUT)));
    if (sent != inputs.Count) throw new Exception("SendInput blocked " + sent + "/" + inputs.Count + " (locked or secure screen)");
  }

  static string Apps() {
    StringBuilder list = new StringBuilder();
    using (PowerShell shell = PowerShell.Create(RunspaceMode.CurrentRunspace)) {
      foreach (PSObject app in shell.AddCommand("Get-StartApps").Invoke()) {
        if (list.Length > 0) list.Append((char)0);
        list.Append(app.Properties["Name"].Value).Append((char)0).Append(app.Properties["AppID"].Value);
      }
    }
    return Base64(list.ToString());
  }

  static void Open(string kind, string value) {
    bool isUrl = value.StartsWith("http://", StringComparison.OrdinalIgnoreCase) || value.StartsWith("https://", StringComparison.OrdinalIgnoreCase);
    if (kind == "url" ? !isUrl : kind != "app") throw new Exception("open refused");
    ProcessStartInfo info = new ProcessStartInfo(kind == "app" ? "shell:AppsFolder\\\\" + value : value);
    info.UseShellExecute = true;
    string failure = null;
    Thread thread = new Thread(delegate() {
      try { using (Process.Start(info)) { } }
      catch (Win32Exception error) { failure = "open failed (Windows error " + error.NativeErrorCode + ")"; }
      catch (Exception error) { failure = "open failed (" + error.GetType().Name + ")"; }
    });
    thread.SetApartmentState(ApartmentState.STA);
    thread.IsBackground = true;
    thread.Start();
    if (thread.Join(${OPEN_WAIT_MS}) && failure != null) throw new Exception(failure);
  }

  static string Handle(string[] p) {
    int width = GetSystemMetrics(0);
    int height = GetSystemMetrics(1);
    if (p[1] == "shot") {
      string data = p.Length > 4
        ? Shot(Int(p[4]), Int(p[5]), Int(p[6]), Int(p[7]), Int(p[2]), Int(p[3]))
        : Shot(0, 0, width, height, Int(p[2]), Int(p[3]));
      return Position(width, height) + " " + data;
    }
    if (p[1] == "probe") {
      string hash = Probe(width, height);
      return Position(width, height) + " " + hash;
    }
    if (p[1] == "live") {
      string live = Live(width, height, Int(p[2]), Int(p[3]), Int(p[4]), p[5]);
      return Position(width, height) + " " + live;
    }
    if (p[1] == "input") {
      if (Int(p[2]) != width || Int(p[3]) != height) throw new Exception("screen size changed");
      Send(p[4], width, height);
    }
    if (p[1] == "apps") {
      string apps = Apps();
      return Position(width, height) + " " + apps;
    }
    if (p[1] == "open") Open(p[2], Encoding.UTF8.GetString(Convert.FromBase64String(p[3])));
    return Position(width, height);
  }

  public static void Run() {
    Environment.SetEnvironmentVariable("${SOURCE_ENV}", null);
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    Stream output = Console.OpenStandardOutput();
    StreamReader reader = new StreamReader(Console.OpenStandardInput(), Encoding.ASCII);
    string line;
    while ((line = reader.ReadLine()) != null) {
      string[] p = line.Trim().Split(' ');
      if (p.Length < 2) continue;
      string reply;
      try { reply = p[0] + " ok " + Handle(p); }
      catch (Exception error) { reply = p[0] + " err " + Base64(error.Message); }
      byte[] bytes = Encoding.ASCII.GetBytes(reply + "\\n");
      output.Write(bytes, 0, bytes.Length);
      output.Flush();
    }
  }
}
`

const HELPER_ARGS = [
  '-NoProfile',
  '-NonInteractive',
  '-Command',
  `$ErrorActionPreference = 'Stop'; Add-Type -TypeDefinition $env:${SOURCE_ENV} -ReferencedAssemblies System.Drawing; [PrayScreen]::Run()`,
]

/** 입력 묶음 → 요청 글 */
export function encodeInputs(inputs: RawInput[]): string {
  return inputs
    .map((input) => {
      if (input.type === 'move') return `m,${input.x},${input.y}`
      if (input.type === 'mouse') return `b,${input.flags},${input.data}`
      return `k,${input.vk},${input.scan},${input.flags}`
    })
    .join(';')
}

const toBase64 = (text: string) => Buffer.from(text, 'utf8').toString('base64')
const fromBase64 = (text: string) => (text === '-' ? '' : Buffer.from(text, 'base64').toString('utf8'))

/** 앱 목록 응답 해석 (이름·AppID 가 번갈아) */
export function parseApps(data: string): StartApp[] {
  const parts = fromBase64(data).split('\0')
  const apps: StartApp[] = []
  for (let i = 0; i + 1 < parts.length; i += 2) if (parts[i] && parts[i + 1]) apps.push({ name: parts[i], id: parts[i + 1] })
  return apps
}

export type HelperReply = { id: number } & ({ position: ScreenPosition; data: string | null } | { error: string })

/** 응답 한 줄 해석. 꼴이 틀리면 null */
export function parseReply(line: string): HelperReply | null {
  const parts = line.trim().split(' ')
  const id = Number(parts[0])
  if (parts[0] === '' || !Number.isInteger(id)) return null
  if (parts[1] === 'err') return { id, error: fromBase64(parts[2] ?? '-') }
  const numbers = parts.slice(2, 6).map(Number)
  if (parts[1] !== 'ok' || parts.length < 7 || !numbers.every(Number.isInteger)) return null
  const [x, y, width, height] = numbers
  return { id, position: { cursor: { x, y }, screen: { width, height }, title: fromBase64(parts[6]) }, data: parts[7] ?? null }
}

/** 도우미를 띄운다. 요청은 보낸 차례대로 하나씩 처리된다 */
export function openScreenHelper(spawn: typeof nodeSpawn = nodeSpawn): ScreenDriver & LiveDriver {
  const waiting = new Map<number, { resolve: (reply: { position: ScreenPosition; data: string | null }) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>()
  let nextId = 1
  let gone: string | null = null
  let stderr = ''
  const child: ChildProcess = spawn('powershell.exe', HELPER_ARGS, {
    env: helperEnv(process.env),
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  })
  const fail = (reason: string) => {
    if (gone !== null) return
    gone = reason
    for (const { reject, timer } of waiting.values()) {
      clearTimeout(timer)
      reject(new ScreenHelperGoneError(reason))
    }
    waiting.clear()
    child.kill()
  }
  child.on('error', (error) => fail(`띄우지 못함: ${error.message}`))
  child.on('exit', (code) => fail(`끝남 (종료 코드 ${code})${stderr ? ` ${stderr.trim()}` : ''}`))
  // 도우미가 먼저 죽으면 쓰기가 EPIPE 를 낸다. 안 들으면 서버가 죽는다
  child.stdin!.on('error', (error) => fail(`연결 끊김: ${error.message}`))
  child.stderr!.on('data', (chunk) => (stderr = `${stderr}${chunk}`.slice(-500)))
  createInterface({ input: child.stdout! }).on('line', (line) => {
    const reply = parseReply(line)
    const entry = reply && waiting.get(reply.id)
    if (!reply || !entry) return
    waiting.delete(reply.id)
    clearTimeout(entry.timer)
    if ('error' in reply) entry.reject(new ScreenRequestError(reply.error))
    else entry.resolve(reply)
  })

  const request = (body: string): Promise<{ position: ScreenPosition; data: string | null }> =>
    new Promise((resolve, reject) => {
      if (gone !== null) return reject(new ScreenHelperGoneError(gone))
      const id = nextId
      nextId += 1
      const timer = setTimeout(() => fail('답이 없음'), id === 1 ? FIRST_REQUEST_TIMEOUT_MS : REQUEST_TIMEOUT_MS)
      waiting.set(id, { resolve, reject, timer })
      child.stdin!.write(`${id} ${body}\n`)
    })

  return {
    position: async () => (await request('pos')).position,
    shot: async (size, region) => {
      const { position, data } = await request(`shot ${size.width} ${size.height}${region ? ` ${region.x} ${region.y} ${region.width} ${region.height}` : ''}`)
      if (!data) throw new ScreenRequestError('그림이 비었다')
      return { ...position, data }
    },
    probe: async () => {
      const { position, data } = await request('probe')
      if (!data) throw new ScreenRequestError('화면 해시가 비었다')
      return { ...position, digest: data }
    },
    live: async (size, quality, knownTag) => {
      const { position, data } = await request(`live ${size.width} ${size.height} ${quality} ${knownTag ?? '-'}`)
      const [tag, jpeg] = (data ?? '').split(':')
      if (!tag || (!jpeg && tag !== knownTag)) throw new ScreenRequestError('그림이 비었다')
      return { ...position, tag, data: jpeg ?? null }
    },
    isGone: () => gone !== null,
    input: async (inputs, screen) => (await request(`input ${screen.width} ${screen.height} ${encodeInputs(inputs)}`)).position,
    apps: async () => parseApps((await request('apps')).data ?? '-'),
    open: async (target) => {
      const value = target.kind === 'app' ? target.id : target.url
      if (!value) throw new ScreenRequestError('시작 메뉴와 맞추지 않은 앱')
      return (await request(`open ${target.kind} ${toBase64(value)}`)).position
    },
    close: () => fail('닫음'),
  }
}
