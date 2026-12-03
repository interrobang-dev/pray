"""
뒷모습(up)·옆모습(right) 인물 레시피의 scale 을 정면 판과 견줘 잰다 (v7-pray 에 처음 썼다. v5 18명 값은 이것으로 정한 것이 아니다).

잣대: idle 첫 칸의 불투명 픽셀로
- 키: 맨 위 줄 ~ 맨 아래 줄
- 머리 폭: 맨 위 줄부터 키의 25% 안의 가로 범위 (정면 키 108 의 27줄 = headBox·headRect 의 머리 띠. 원본 px 에서도 같은 몫이 되게 키에 비례)
- 몸통 폭: 키의 45% 높이 줄의 가로 범위
기존 판(office-v5-down 과 office-v5-<방향>)의 인물마다 (방향 잣대 ÷ 정면 잣대) 비율을 재 잣대별 중앙값 R 을 얻고,
새 인물은 정면 아틀라스 잣대 × R 을 원본 px 잣대로 나눈 배율을 잣대마다 구해 그 중앙값을 낸다.
결과는 출력만 한다 — 레시피 scale 에 손으로 적고 미리보기로 확인한다.

사용:
  python tools/sprites/side_scale.py --atlas-dir web/public/office --recipe tools/sprites/recipes/office-pray-up.json \
      --source-dir <원본 폴더> --down office-pray-down
"""
import argparse
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
from spritelib import figure_slots  # noqa: E402

HEAD_SHARE = 27 / 108


def measure(alpha: np.ndarray) -> dict[str, float]:
    ys = np.nonzero(alpha.any(axis=1))[0]
    top, bottom = int(ys.min()), int(ys.max())
    head = np.nonzero(alpha[top:top + max(1, round((bottom - top + 1) * HEAD_SHARE))].any(axis=0))[0]
    row = alpha[top + int((bottom - top) * 0.45)]
    xs = np.nonzero(row)[0]
    return {'height': bottom - top + 1, 'head': int(head.max() - head.min() + 1), 'torso': int(xs.max() - xs.min() + 1)}


def atlas_idle(atlas_dir: Path, name: str, character: str, direction: str | None) -> np.ndarray:
    data = json.loads((atlas_dir / f'{name}.json').read_text(encoding='utf-8'))
    pixels = np.array(Image.open(atlas_dir / data['meta']['image']).convert('RGBA'))[..., 3] > 0
    key = f'char/{character}/{direction}/idle' if direction else f'char/{character}/idle'
    f = data['frames'][data['animations'][key][0]]['frame']
    return pixels[f['y']:f['y'] + f['h'], f['x']:f['x'] + f['w']]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--atlas-dir', required=True, type=Path)
    parser.add_argument('--recipe', required=True, type=Path, help='새 인물의 방향 레시피 (up 또는 right)')
    parser.add_argument('--source-dir', required=True, type=Path)
    parser.add_argument('--down', required=True, help='새 인물의 정면 아틀라스 이름')
    parser.add_argument('--base', default='office-v5', help='비율을 잴 기존 판 접두사 (<base>-down·<base>-<방향>)')
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding='utf-8')
    recipe = json.loads(args.recipe.read_text(encoding='utf-8'))
    direction = recipe['direction']
    base_down = json.loads((args.atlas_dir / f'{args.base}-down.json').read_text(encoding='utf-8'))
    ratios: dict[str, list[float]] = {'height': [], 'head': [], 'torso': []}
    for c in base_down['meta']['jkCorp']['characters']:
        d = measure(atlas_idle(args.atlas_dir, f'{args.base}-down', c['id'], None))
        s = measure(atlas_idle(args.atlas_dir, f'{args.base}-{direction}', c['id'], direction))
        for k in ratios:
            ratios[k].append(s[k] / d[k])
    median = {k: float(np.median(v)) for k, v in ratios.items()}
    for character in recipe['characters']:
        row = next(r for r in character['rows'] if r['state'] == 'idle')
        frames, _ = figure_slots(args.source_dir / row['strip'], row['count'], 1, 0)
        source = measure(frames[0][..., 3] > 127)
        down = measure(atlas_idle(args.atlas_dir, args.down, character['id'], None))
        scales = {k: median[k] * down[k] / source[k] for k in median}
        print(json.dumps({'direction': direction, 'character': character['id'],
                          'ratioMedian': {k: round(v, 4) for k, v in median.items()},
                          'ratioRange': {k: [round(min(v), 3), round(max(v), 3)] for k, v in ratios.items()},
                          'down': down, 'source': source, 'scales': {k: round(v, 4) for k, v in scales.items()},
                          'scale': round(float(np.median(list(scales.values()))), 4)}, ensure_ascii=False))


if __name__ == '__main__':
    main()
