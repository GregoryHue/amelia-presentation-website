#!/usr/bin/env bash
# Turns a video into a transparent WebP image sequence for scroll-scrubbed
# animations (the format used by the Approach page's ScrubbedFrames).
#
# - Drops the audio.
# - Removes the black background: only black connected to the frame's
#   border is made transparent, so dark shadows inside the subject stay.
# - Shrinks the subject's outline by a few pixels and feathers it, so no
#   dark fringe shows on a light background.
#
# Usage:
#   scripts/video-to-frames.sh <input-video> <output-dir> [options]
#
# Options:
#   --size N        resize to N px wide (height keeps the aspect ratio).
#                   Default: keep the video's own size.
#   --quality N     WebP quality 0-100. Default: 75.
#   --threshold N   0-255; pixels whose R, G and B are all <= N count as
#                   background black. Default: 24.
#   --erode N       pixels shaved off the subject's outline. Default: 3.
#   --fps N         frames per second to extract. Default: the video's own.
#
# Example (regenerating the Approach page frames, from the project root;
# the deploy workflow runs the same command):
#   scripts/video-to-frames.sh src/assets/map_transition.mp4 src/assets/map-frames
#
# Requires: node (any recent version). ffmpeg is used if installed;
# otherwise a temporary copy is downloaded with npm and removed afterwards.

set -euo pipefail

usage() {
  sed -n '2,/^$/p' "$0" | sed 's/^# \{0,1\}//'
  exit "${1:-0}"
}

[[ $# -ge 2 ]] || usage 1
INPUT=$1
OUTDIR=$2
shift 2

SIZE=""
QUALITY=75
THRESHOLD=24
ERODE=3
FPS=""
while [[ $# -gt 0 ]]; do
  case $1 in
    --size) SIZE=$2; shift 2 ;;
    --quality) QUALITY=$2; shift 2 ;;
    --threshold) THRESHOLD=$2; shift 2 ;;
    --erode) ERODE=$2; shift 2 ;;
    --fps) FPS=$2; shift 2 ;;
    -h|--help) usage 0 ;;
    *) echo "Unknown option: $1" >&2; usage 1 ;;
  esac
done

[[ -f $INPUT ]] || { echo "Input not found: $INPUT" >&2; exit 1; }
command -v node >/dev/null || { echo "node is required" >&2; exit 1; }

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

if command -v ffmpeg >/dev/null; then
  FFMPEG=ffmpeg
else
  echo "ffmpeg not found, downloading a temporary copy..." >&2
  (cd "$WORK" && npm init -y >/dev/null && npm install --silent --no-audit --no-fund ffmpeg-static >/dev/null)
  FFMPEG=$(cd "$WORK" && node -p "require('ffmpeg-static')")
fi

# Build the filter chain applied before keying (fps / resize).
FILTERS=()
[[ -n $FPS ]] && FILTERS+=("fps=$FPS")
[[ -n $SIZE ]] && FILTERS+=("scale=$SIZE:-2:flags=lanczos")
VF_ARGS=()
if [[ ${#FILTERS[@]} -gt 0 ]]; then
  VF_ARGS=(-vf "$(IFS=,; echo "${FILTERS[*]}")")
fi

# Output dimensions and frame rate, read from one decoded frame.
PROBE=$("$FFMPEG" -hide_banner -i "$INPUT" -an "${VF_ARGS[@]}" -frames:v 1 -f null - 2>&1 || true)
DIMS=$(grep -oE 'Video: .*' <<<"$PROBE" | tail -1 | grep -oE '[0-9]{2,5}x[0-9]{2,5}' | head -1)
[[ -n $DIMS ]] || { echo "Could not read video dimensions" >&2; exit 1; }
WIDTH=${DIMS%x*}
HEIGHT=${DIMS#*x}
RATE=${FPS:-$(grep -oE '[0-9.]+ fps' <<<"$PROBE" | head -1 | cut -d' ' -f1)}
RATE=${RATE:-24}
echo "Converting $INPUT -> ${WIDTH}x${HEIGHT} @ ${RATE} fps" >&2

cat >"$WORK/key.mjs" <<'NODE'
// rgb24 frames in on stdin, rgba frames out on stdout.
const [W, H, T, ERODE] = process.argv.slice(2).map(Number);
const N = W * H;
const FRAME = N * 3;
const bg = new Uint8Array(N);
const dist = new Uint16Array(N);
const queue = new Int32Array(N);
const a0 = new Float32Array(N);
const a1 = new Float32Array(N);

function neighbours(i, fn) {
  const x = i % W;
  if (x > 0) fn(i - 1);
  if (x < W - 1) fn(i + 1);
  if (i >= W) fn(i - W);
  if (i < N - W) fn(i + W);
}

function boxBlur(src, dst) {
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let s = 0, c = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
          s += src[yy * W + xx];
          c++;
        }
      dst[y * W + x] = s / c;
    }
}

function processFrame(rgb) {
  // 1. Background: near-black pixels connected to the border.
  bg.fill(0);
  let head = 0, tail = 0;
  const dark = (i) => rgb[i * 3] <= T && rgb[i * 3 + 1] <= T && rgb[i * 3 + 2] <= T;
  const seed = (i) => { if (!bg[i] && dark(i)) { bg[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < W; x++) { seed(x); seed((H - 1) * W + x); }
  for (let y = 0; y < H; y++) { seed(y * W); seed(y * W + W - 1); }
  while (head < tail) neighbours(queue[head++], seed);

  // 2. Distance from the background; keep pixels further than ERODE, feather.
  dist.fill(65535);
  head = 0; tail = 0;
  for (let i = 0; i < N; i++) if (bg[i]) { dist[i] = 0; queue[tail++] = i; }
  while (head < tail) {
    const i = queue[head++];
    const d = dist[i] + 1;
    if (d > ERODE + 4) continue;
    neighbours(i, (j) => { if (dist[j] > d) { dist[j] = d; queue[tail++] = j; } });
  }
  for (let i = 0; i < N; i++) a0[i] = dist[i] > ERODE ? 1 : 0;
  boxBlur(a0, a1);
  boxBlur(a1, a0);

  // 3. Feathered edge pixels take the colour of the nearest kept pixel.
  const out = Buffer.alloc(N * 4);
  const filled = new Uint8Array(N);
  head = 0; tail = 0;
  for (let i = 0; i < N; i++)
    if (dist[i] > ERODE) {
      out[i * 4] = rgb[i * 3];
      out[i * 4 + 1] = rgb[i * 3 + 1];
      out[i * 4 + 2] = rgb[i * 3 + 2];
      filled[i] = 1;
      if (dist[i] <= ERODE + 2) queue[tail++] = i;
    }
  while (head < tail) {
    const i = queue[head++];
    neighbours(i, (j) => {
      if (filled[j] || a0[j] <= 0) return;
      filled[j] = 1;
      out[j * 4] = out[i * 4];
      out[j * 4 + 1] = out[i * 4 + 1];
      out[j * 4 + 2] = out[i * 4 + 2];
      queue[tail++] = j;
    });
  }
  for (let i = 0; i < N; i++) out[i * 4 + 3] = Math.round(a0[i] * 255);
  return out;
}

let buf = Buffer.alloc(0);
let count = 0;
process.stdin.on('data', (chunk) => {
  buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
  while (buf.length >= FRAME) {
    const frame = Buffer.from(buf.subarray(0, FRAME));
    buf = buf.subarray(FRAME);
    process.stdout.write(processFrame(frame));
    process.stderr.write(`\rframe ${++count}`);
  }
});
process.stdin.on('end', () => process.stderr.write('\n'));
NODE

mkdir -p "$OUTDIR"
rm -f "$OUTDIR"/frame_*.webp

"$FFMPEG" -hide_banner -loglevel error -i "$INPUT" -an "${VF_ARGS[@]}" -f rawvideo -pix_fmt rgb24 - \
  | node "$WORK/key.mjs" "$WIDTH" "$HEIGHT" "$THRESHOLD" "$ERODE" \
  | "$FFMPEG" -hide_banner -loglevel error -f rawvideo -pix_fmt rgba -s "${WIDTH}x${HEIGHT}" -r "$RATE" -i - \
      -c:v libwebp -quality "$QUALITY" -compression_level 6 -start_number 0 "$OUTDIR/frame_%03d.webp"

COUNT=$(ls "$OUTDIR"/frame_*.webp | wc -l)
echo "Done: $COUNT frames, $(du -sh "$OUTDIR" | cut -f1) in $OUTDIR" >&2
