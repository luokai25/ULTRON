---
name: audio-video
description: Convert, trim, compress and join audio and video with ffmpeg
---
# Audio and video

```bash
ffmpeg -y -v error -f lavfi -i testsrc=size=640x360:rate=25 -f lavfi -i sine=frequency=440 -t 3 -c:v libx264 -pix_fmt yuv420p -c:a aac in.mp4
ffmpeg -y -v error -i in.mp4 -vn -c:a libmp3lame -q:a 2 audio.mp3
ffmpeg -y -v error -ss 1 -t 1 -i in.mp4 -c:v libx264 -c:a aac clip.mp4
ffmpeg -y -v error -i in.mp4 -vf scale=320:-2 -c:v libx264 -crf 30 small.mp4
ffmpeg -y -v error -i in.mp4 -vf "fps=8,scale=240:-2" -t 2 preview.gif
printf "file 'clip.mp4'\nfile 'clip.mp4'\n" > list.txt
ffmpeg -y -v error -f concat -safe 0 -i list.txt -c copy joined.mp4
ffprobe -v error -show_entries format=duration -of csv=p=0 joined.mp4
```

Long encodes: run with `"background":true` and check with ubuntu.job. Use `-preset veryfast` on the phone.
