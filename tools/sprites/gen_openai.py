"""
OpenAI 이미지 API(gpt-image)로 스프라이트 생성 원본을 만든다 (v7-pray 판에 처음 썼다). 과금 경로라 비용 상한·로그를 지킨다.

- 키: --env-file 로 준 .env 파일에서 OPENAI_API_KEY 한 줄만 읽거나, 없으면 환경 변수 OPENAI_API_KEY. 저장소에 키 경로·값을 두지 않는다.
  키는 화면·로그·파일 어디에도 쓰지 않는다
- 요청: 참조 그림이 있으면 images/edits (image[] 로 여러 장), 없으면 images/generations. 결과는 <out-dir>/drafts/<name>-a<attempt>.png
  (고른 것을 GUIDE 의 이름으로 옮기는 것은 사람·Claude 가 한다)
- 로그: <out-dir>/log.jsonl (--log 로 바꿈) 한 줄 = 요청 하나. 시각·이름·attempt·모델·프롬프트 전문·옵션·참조(경로·sha256)·
  성공 여부·오류·걸린 시간·비용(응답 usage 토큰 × 단가, 없으면 호출 전 예상치)·결과 경로. 실패도 남긴다
- 비용 상한 --cap (달러, 기본 6): 로그 누적 + 진행 중 예상 + 이번 예상이 넘으면 부르지 않고 멈춘다
- 중복 금지: 같은 (모델·프롬프트·옵션·참조 sha·attempt) 가 로그에 성공으로 있으면 부르지 않는다. 다시 뽑기는 --attempt 를 올린다

사용:
  python tools/sprites/gen_openai.py --env-file <.env> --out-dir <원본 폴더> --jobs <jobs.json> [--concurrency 3]
  jobs.json = [{"name": "pray-base", "attempt": 1, "prompt_file": "...", "refs": ["..."], "size": "1024x1536", "quality": "high"}]
  python tools/sprites/gen_openai.py --out-dir <원본 폴더> --cost        # 로그 누적 비용만
"""
import argparse
import base64
import concurrent.futures
import datetime
import hashlib
import json
import os
import pathlib
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid

MODEL = 'gpt-image-2.6-flare'
# 100만 토큰당 달러 (crossroads-tavern tools/character-art 가 쓴 2026-11-23 가격표)
PRICE = {'image_input': 8.0, 'text_input': 5.0, 'image_output': 30.0}
# 호출 전 예상치 (보수적으로). 실측은 참조 1~2장 high 약 $0.055~0.068
ESTIMATE = {'low': 0.03, 'medium': 0.08, 'high': 0.15}
ESTIMATE_PER_REFERENCE = 0.01

lock = threading.Lock()
reserved = [0.0]


def read_key(env_file: str | None) -> str:
    if env_file:
        for line in pathlib.Path(env_file).read_text(encoding='utf-8').splitlines():
            line = line.strip()
            if line.startswith('OPENAI_API_KEY='):
                value = line.split('=', 1)[1].strip().strip('"').strip("'")
                if value:
                    return value
        sys.exit('--env-file 에 OPENAI_API_KEY 가 없다')
    value = os.environ.get('OPENAI_API_KEY', '')
    if not value:
        sys.exit('키가 없다: --env-file 또는 환경 변수 OPENAI_API_KEY')
    return value


def read_log(log: pathlib.Path) -> list[dict]:
    if not log.exists():
        return []
    return [json.loads(line) for line in log.read_text(encoding='utf-8').splitlines() if line.strip()]


def append_log(log: pathlib.Path, entry: dict) -> None:
    with lock:
        log.parent.mkdir(parents=True, exist_ok=True)
        with log.open('a', encoding='utf-8') as file:
            file.write(json.dumps(entry, ensure_ascii=False) + '\n')


def spent(log: pathlib.Path) -> float:
    return sum(entry.get('cost_usd', 0.0) for entry in read_log(log))


def sha256(path: pathlib.Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def request_json(url: str, body: bytes, headers: dict) -> dict:
    """429·5xx·네트워크 오류만 두 번 더 (그 밖의 4xx 는 바로 실패)"""
    last = None
    for attempt in range(3):
        request = urllib.request.Request(url, data=body, headers=headers, method='POST')
        try:
            with urllib.request.urlopen(request, timeout=420) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            last = f'HTTP {error.code}: {error.read().decode("utf-8", "replace")[:1500]}'
            if error.code != 429 and error.code < 500:
                break
        except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
            last = f'network: {error}'
        time.sleep(15 * (attempt + 1))
    raise RuntimeError(last)


def multipart(fields: dict, files: list[pathlib.Path]) -> tuple[bytes, str]:
    boundary = uuid.uuid4().hex
    parts = [f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in fields.items()]
    for path in files:
        mime = 'image/png' if path.suffix.lower() == '.png' else 'image/jpeg'
        parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="image[]"; filename="{path.name}"\r\n'
                     f'Content-Type: {mime}\r\n\r\n'.encode() + path.read_bytes() + b'\r\n')
    parts.append(f'--{boundary}--\r\n'.encode())
    return b''.join(parts), f'multipart/form-data; boundary={boundary}'


def call(key: str, model: str, prompt: str, options: dict, refs: list[pathlib.Path]) -> tuple[bytes, dict | None, float | None]:
    headers = {'Authorization': 'Bearer ' + key}
    if refs:
        body, content_type = multipart({**{k: str(v) for k, v in options.items()}, 'model': model, 'prompt': prompt}, refs)
        headers['Content-Type'] = content_type
        response = request_json('https://api.openai.com/v1/images/edits', body, headers)
    else:
        headers['Content-Type'] = 'application/json'
        payload = json.dumps({**options, 'model': model, 'prompt': prompt}).encode()
        response = request_json('https://api.openai.com/v1/images/generations', payload, headers)
    image = base64.b64decode(response['data'][0]['b64_json'])
    usage = response.get('usage')
    cost = None
    if usage:
        details = usage.get('input_tokens_details') or {}
        image_in = details.get('image_tokens', 0)
        text_in = details.get('text_tokens', usage.get('input_tokens', 0) - image_in)
        cost = (image_in * PRICE['image_input'] + text_in * PRICE['text_input']
                + usage.get('output_tokens', 0) * PRICE['image_output']) / 1_000_000
    return image, usage, cost


def run_job(job: dict, key: str, out_dir: pathlib.Path, log: pathlib.Path, cap: float, base: pathlib.Path) -> str:
    model = job.get('model', MODEL)
    prompt = (base / job['prompt_file']).read_text(encoding='utf-8').strip() if 'prompt_file' in job else job['prompt']
    if job.get('prompt_suffix'):
        prompt += '\n\n' + job['prompt_suffix']
    refs = [(base / r).resolve() for r in job.get('refs', [])]
    options = {'size': job.get('size', '1024x1024'), 'quality': job.get('quality', 'high'),
               'output_format': 'png', 'background': 'opaque', 'n': 1}
    ref_info = [{'path': str(r), 'sha256': sha256(r)} for r in refs]
    request_key = hashlib.sha256(json.dumps([model, prompt, options, [r['sha256'] for r in ref_info], job['attempt']]).encode()).hexdigest()
    name = f"{job['name']}-a{job['attempt']}"
    with lock:
        if any(e.get('request_key') == request_key and e.get('ok') for e in read_log(log)):
            return f'{name}: 같은 요청이 이미 성공해 부르지 않음'
        estimate = ESTIMATE[options['quality']] + ESTIMATE_PER_REFERENCE * len(refs)
        total = spent(log) + reserved[0] + estimate
        if total > cap:
            return f'{name}: 멈춤 — 상한 ${cap:.2f} 를 넘는다 (누적+진행 중+이번 예상 ${total:.3f})'
        reserved[0] += estimate
    started = time.time()
    entry = {'time': datetime.datetime.now().astimezone().isoformat(timespec='seconds'), 'name': job['name'], 'attempt': job['attempt'],
             'model': model, 'prompt': prompt, 'options': options, 'refs': ref_info, 'request_key': request_key}
    try:
        image, usage, cost = call(key, model, prompt, options, refs)
        path = out_dir / 'drafts' / f'{name}.png'
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(image)
        entry.update(ok=True, usage=usage, cost_usd=cost if cost is not None else estimate,
                     cost_basis='usage' if cost is not None else 'estimate', output=str(path))
        message = f'{name}: ${entry["cost_usd"]:.4f} → {path}'
    except Exception as error:  # 실패도 로그에 (비용 0 으로 본다: 청구되지 않는 오류 응답)
        entry.update(ok=False, error=str(error)[:2000], cost_usd=0.0)
        message = f'{name}: 실패 {str(error)[:300]}'
    finally:
        with lock:
            reserved[0] -= estimate
    entry['seconds'] = round(time.time() - started, 1)
    append_log(log, entry)
    return message


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--out-dir', required=True, type=pathlib.Path, help='생성 원본 폴더 (결과는 그 drafts/)')
    parser.add_argument('--jobs', type=pathlib.Path, help='요청 목록 JSON. 안의 상대 경로는 --out-dir 기준')
    parser.add_argument('--env-file', help='OPENAI_API_KEY 한 줄을 읽을 .env (없으면 환경 변수)')
    parser.add_argument('--log', type=pathlib.Path, help='기본 <out-dir>/log.jsonl')
    parser.add_argument('--cap', type=float, default=6.0, help='누적 비용 상한 (달러)')
    parser.add_argument('--concurrency', type=int, default=3)
    parser.add_argument('--cost', action='store_true', help='로그 누적 비용만 출력')
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding='utf-8')
    log = args.log or args.out_dir / 'log.jsonl'
    if args.cost or not args.jobs:
        entries = read_log(log)
        print(f'요청 {len(entries)}건 (성공 {sum(1 for e in entries if e.get("ok"))}), 누적 ${spent(log):.4f} / 상한 ${args.cap:.2f}')
        return
    jobs = json.loads(args.jobs.read_text(encoding='utf-8'))
    key = read_key(args.env_file)
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.concurrency) as pool:
        for message in pool.map(lambda job: run_job(job, key, args.out_dir, log, args.cap, args.out_dir), jobs):
            print(message, flush=True)
    print(f'누적 ${spent(log):.4f} / 상한 ${args.cap:.2f}')


if __name__ == '__main__':
    main()
