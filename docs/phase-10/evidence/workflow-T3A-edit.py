import re, subprocess, json
def ts(x): h,m,s=x.replace(',','.').split(':'); return int(h)*3600+int(m)*60+float(s)
def fmt(t): ms=int(round(t*1000)); return f"{ms//3600000:02}:{ms//60000%60:02}:{ms//1000%60:02},{ms%1000:03}"
cues=[(ts(a),ts(b),t.strip().replace('\n',' ')) for a,b,t in re.findall(r'(\d\d:\d\d:\d\d,\d+) --> (\d\d:\d\d:\d\d,\d+)\n(.*?)(?:\n\n|\Z)', open('tos-15-75.srt').read(), re.S)]
# keep cue spans with 0.3 s padding; merge gaps under 1.0 s; extend to >= 30 s by widening padding
def ranges(pad):
    rs=[]
    for a,b,_ in cues:
        a,b=max(0,a-pad),min(60,b+pad)
        if rs and a-rs[-1][1]<1.0: rs[-1][1]=max(rs[-1][1],b)
        else: rs.append([a,b])
    return rs
pad=0.15
keep=sorted(sorted(cues,key=lambda c:-len(c[2]))[:6],key=lambda c:c[0])
while sum(b-a+2*pad for a,b,_ in keep)>20: keep.pop(min(range(len(keep)),key=lambda i:len(keep[i][2])))
cues=keep
rs=ranges(pad)
# retime subtitles onto the output timeline
out=[]; acc=0
for a,b in rs:
    for s,e,t in cues:
        if s>=a and e<=b: out.append((acc+s-a,acc+e-a,t))
    acc+=b-a
open('out.srt','w').write('\n'.join(f"{i+1}\n{fmt(s)} --> {fmt(e)}\n{t}\n" for i,(s,e,t) in enumerate(out)))
parts=''.join(f"[0:v]trim={a:.3f}:{b:.3f},setpts=PTS-STARTPTS[v{i}];[0:a]atrim={a:.3f}:{b:.3f},asetpts=PTS-STARTPTS[a{i}];" for i,(a,b) in enumerate(rs))
cat=''.join(f"[v{i}][a{i}]" for i in range(len(rs)))+f"concat=n={len(rs)}:v=1:a=1[cv][ca];"
fc=parts+cat+"[cv]crop=266:266:(iw-266)/2:0,scale=1080:1080:flags=lanczos,subtitles=out.srt:force_style='FontSize=14,Alignment=8,MarginV=40,Outline=2'[vo];[ca]loudnorm=I=-14:TP=-1.5:LRA=11[ao]"
subprocess.run(['ffmpeg','-v','error','-y','-i','tos-15-75.mp4','-filter_complex',fc,'-map','[vo]','-map','[ao]','-c:v','libx264','-preset','slow','-crf','17','-c:a','aac','-b:a','192k','reel.mp4'],check=True)
print(json.dumps({'ranges':[[round(a,2),round(b,2)] for a,b in rs],'pad':round(pad,2),'seconds':round(sum(b-a for a,b in rs),2),'cues':len(out)}))
