#!/usr/bin/env bash
set -euo pipefail

FFMPEG_TAG="${FFMPEG_TAG:-n7.1.5}"
WORK_DIR="${WORK_DIR:-/tmp/ffmpeg-build}"
OUT_DIR="${OUT_DIR:-$PWD/dist-ffmpeg-linux-x64}"

rm -rf "$WORK_DIR" "$OUT_DIR"
mkdir -p "$WORK_DIR" "$OUT_DIR"

echo "Cloning FFmpeg tag $FFMPEG_TAG..."
git clone --depth 1 --branch "$FFMPEG_TAG" https://github.com/FFmpeg/FFmpeg.git "$WORK_DIR/src"

cd "$WORK_DIR/src"
./configure \
  --prefix="$OUT_DIR" \
  --disable-gpl \
  --disable-nonfree \
  --disable-version3 \
  --enable-shared \
  --disable-static \
  --disable-doc \
  --disable-ffplay \
  --disable-debug \
  --disable-autodetect \
  --enable-small \
  --enable-zlib \
  --enable-libmp3lame \
  --enable-libvpx \
  --enable-libopus \
  --enable-libopenh264 \
  --extra-ldflags='-Wl,-rpath,$ORIGIN/../lib'

make -j"$(nproc)"
make install

# 仅保留运行所需 bin 与 lib，剔除开发文件
rm -rf "$OUT_DIR/include" "$OUT_DIR/share" "$OUT_DIR/lib/pkgconfig"

# 收集非基础 glibc/libstdc++ 运行时的第三方共享库依赖
collect_deps() {
  local target="$1"
  ldd "$target" 2>/dev/null | awk '/=> \// {print $3}' | while read -r libpath; do
    [ -e "$libpath" ] || continue
    local base
    base="$(basename "$libpath")"
    case "$base" in
      linux-vdso*|ld-linux*|libc.so*|libm.so*|libpthread.so*|libdl.so*|librt.so*|libgcc_s.so*|libstdc++.so*|libresolv.so*|libnss_*|libz.so*)
        continue
        ;;
      libav*|libsw*)
        continue
        ;;
    esac
    if [ ! -e "$OUT_DIR/lib/$base" ]; then
      cp -L "$libpath" "$OUT_DIR/lib/$base"
      chmod 0755 "$OUT_DIR/lib/$base"
      # 若 soname 与真实文件名不同，补齐软链并继续递归扫描
      local soname
      soname="$(patchelf --print-soname "$OUT_DIR/lib/$base" 2>/dev/null || true)"
      if [ -n "$soname" ] && [ "$soname" != "$base" ] && [ ! -e "$OUT_DIR/lib/$soname" ]; then
        ln -s "$base" "$OUT_DIR/lib/$soname"
      fi
    fi
  done
}

collect_deps "$OUT_DIR/bin/ffmpeg"
collect_deps "$OUT_DIR/bin/ffprobe"
for sofile in "$OUT_DIR/lib/"*.so*; do
  [ -f "$sofile" ] && [ ! -L "$sofile" ] && collect_deps "$sofile"
done

# 重写 RPATH 为相对 $ORIGIN 并 strip
patchelf --set-rpath '$ORIGIN/../lib' "$OUT_DIR/bin/ffmpeg" "$OUT_DIR/bin/ffprobe"
for sofile in "$OUT_DIR/lib/"*.so*; do
  if [ -f "$sofile" ] && [ ! -L "$sofile" ]; then
    patchelf --set-rpath '$ORIGIN' "$sofile" || true
    strip --strip-unneeded "$sofile" || true
  fi
done
strip --strip-unneeded "$OUT_DIR/bin/ffmpeg" "$OUT_DIR/bin/ffprobe" || true

cp "$WORK_DIR/src/COPYING.LGPLv2.1" "$OUT_DIR/COPYING.LGPLv2.1"

# 在纯隔离环境中就地验证二进制
echo "=== Verifying standalone execution ==="
env -i PATH="/usr/bin:/bin" "$OUT_DIR/bin/ffmpeg" -version
env -i PATH="/usr/bin:/bin" "$OUT_DIR/bin/ffprobe" -version

# 验证无 GPL/version3 标志
if "$OUT_DIR/bin/ffmpeg" -version | grep -qiE "enable-gpl|enable-version3|enable-nonfree"; then
  echo "ERROR: Unexpected GPL/version3/nonfree flags detected!"
  exit 1
fi

# 跑通 probe + MP4(libopenh264+aac) + trim + MP3(libmp3lame)
TEST_TMP="$WORK_DIR/smoke"
mkdir -p "$TEST_TMP"
env -i PATH="/usr/bin:/bin" "$OUT_DIR/bin/ffmpeg" -y -f lavfi -i testsrc=size=320x240:rate=24:duration=2 -f lavfi -i sine=frequency=440:duration=2 -c:v libopenh264 -c:a aac -movflags +faststart "$TEST_TMP/sample.mp4"
env -i PATH="/usr/bin:/bin" "$OUT_DIR/bin/ffprobe" -v quiet -print_format json -show_format -show_streams "$TEST_TMP/sample.mp4" | head -n 30
env -i PATH="/usr/bin:/bin" "$OUT_DIR/bin/ffmpeg" -y -ss 0.5 -to 1.5 -i "$TEST_TMP/sample.mp4" -c:v libopenh264 -c:a aac "$TEST_TMP/trimmed.mp4"
env -i PATH="/usr/bin:/bin" "$OUT_DIR/bin/ffmpeg" -y -i "$TEST_TMP/sample.mp4" -vn -c:a libmp3lame -b:a 192k "$TEST_TMP/audio.mp3"

echo "=== File sizes ==="
ls -lh "$OUT_DIR/bin" "$OUT_DIR/lib"
