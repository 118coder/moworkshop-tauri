"""生成模板自带的原创黑底冲击光环（滤色混合）；不依赖外部素材。"""
from PIL import Image,ImageDraw,ImageFilter,ImageChops
from math import pi,sin,cos
from random import Random
from pathlib import Path
import subprocess
w,h=960,540
out=Path(__file__).resolve().parents[1]/'frontend/assets/impact.webm'
proc=subprocess.Popen(['ffmpeg','-loglevel','error','-y','-f','rawvideo','-pixel_format','rgb24','-video_size',f'{w}x{h}','-framerate','30','-i','pipe:0','-c:v','libvpx-vp9','-pix_fmt','yuv420p','-crf','22','-b:v','0','-deadline','realtime','-cpu-used','5',str(out)],stdin=subprocess.PIPE)
for frame in range(21):
 t=frame/20
 im=Image.new('RGB',(w,h));d=ImageDraw.Draw(im);rng=Random(925)
 def pt(a,r):return (w/2+cos(a)*r,h/2+sin(a)*r)
 def col(rgb,alpha):return tuple(round(c*max(0,min(1,alpha))) for c in rgb)
 for j in range(94):
  a=rng.random()*pi*2; r=(1-(1-t)**3)*rng.uniform(145,500);p=(r+8)*rng.uniform(.48,.94);aa=rng.uniform(.002,.032)
  d.polygon([pt(a,r+40),pt(a-aa,p),pt(a,p*.59),pt(a+aa,p)],fill=col((255,195,91) if j%3 else (145,222,255),(1-t)**1.6*rng.uniform(.38,1.5)))
 for i in range(3):
  r=(20+330*(1-(1-t)**3))*(1-i*.16);d.ellipse([480-r,270-r*.82,480+r,270+r*.82],outline=col((255,222,150) if i!=1 else (151,221,255),(1-t)**2),width=max(1,round((1-t)*7/(i+1))))
 for a in [0,.78,pi/2,2.35]:
  r=470*max(0,1-t*2.4)**2
  d.polygon([pt(a,r),pt(a+pi/2,r*.054),pt(a+pi,r),pt(a-pi/2,r*.054)],fill=col((255,254,226),1-2*t))
 glow=im.filter(ImageFilter.GaussianBlur(9));img=ImageChops.add(im,ImageChops.add(glow,glow));proc.stdin.write(img.tobytes())
proc.stdin.close();assert proc.wait()==0
