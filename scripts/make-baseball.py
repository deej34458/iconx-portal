# Generates the baseball seam SVG (inline markup) and the stitch animation delays.
import math, sys
def bez(p0,p1,p2,p3,t):
    u=1-t
    x=u**3*p0[0]+3*u*u*t*p1[0]+3*u*t*t*p2[0]+t**3*p3[0]
    y=u**3*p0[1]+3*u*u*t*p1[1]+3*u*t*t*p2[1]+t**3*p3[1]
    dx=3*u*u*(p1[0]-p0[0])+6*u*t*(p2[0]-p1[0])+3*t*t*(p3[0]-p2[0])
    dy=3*u*u*(p1[1]-p0[1])+6*u*t*(p2[1]-p1[1])+3*t*t*(p3[1]-p2[1])
    l=math.hypot(dx,dy); return (x,y),(dx/l,dy/l)
C=(500,500); R=470
def onrim(deg): a=math.radians(deg); return (C[0]+R*math.cos(a), C[1]-R*math.sin(a))
seams=[
  (onrim(128),(455,300),(455,700),onrim(232)),   # left seam bows toward center
  (onrim(52),(545,300),(545,700),onrim(-52)),    # right seam
]
N=int(sys.argv[1]) if len(sys.argv)>1 else 24
out=[]; idx=0
paths=[]
for s in seams:
    p0,p1,p2,p3=s
    paths.append(f'M{p0[0]:.1f} {p0[1]:.1f}C{p1[0]:.1f} {p1[1]:.1f} {p2[0]:.1f} {p2[1]:.1f} {p3[0]:.1f} {p3[1]:.1f}')
    for k in range(1,N):
        t=k/N
        (x,y),(tx,ty)=bez(*s,t)
        nx,ny=-ty,tx
        if math.hypot(x-C[0],y-C[1])>R-30: continue
        a1=(x+nx*4,y+ny*4); b1=(x+nx*19-tx*10,y+ny*19-ty*10)
        a2=(x-nx*4,y-ny*4); b2=(x-nx*19-tx*10,y-ny*19-ty*10)
        idx+=1
        out.append(f'<path class="st s{idx}" d="M{b1[0]:.1f} {b1[1]:.1f}L{a1[0]:.1f} {a1[1]:.1f}M{b2[0]:.1f} {b2[1]:.1f}L{a2[0]:.1f} {a2[1]:.1f}"/>')
svg=(f'<svg class="ball" viewBox="0 0 1000 1000" aria-hidden="true" focusable="false">'
     f'<circle class="hide" cx="500" cy="500" r="{R}"/>'
     + ''.join(f'<path class="seam" d="{d}"/>' for d in paths)
     + '<g class="stitches">' + ''.join(out) + '</g></svg>')
css='\n'.join(f'.s{i}{{animation-delay:{0.25+i*0.045:.3f}s}}' for i in range(1,idx+1))
open('/tmp/ball.svg.txt','w').write(svg); open('/tmp/ball.css.txt','w').write(css)
print(idx,'stitches', len(svg),'bytes')
