# Playback fixtures

These are locally generated two-second, 160×90 solid-color test videos with no audio or external footage. They verify actual browser MP4 and HLS decoding. No real user data or network media is included.

To regenerate with FFmpeg, run **inside this fixture directory**:

```text
ffmpeg -f lavfi -i color=c=0x436e87:s=160x90:r=10 -t 2 -c:v libx264 -pix_fmt yuv420p -g 10 -movflags +faststart -y sample.mp4
ffmpeg -i sample.mp4 -c copy -hls_time 1 -hls_segment_type fmp4 -hls_list_size 0 -y sample.m3u8
```
