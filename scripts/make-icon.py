import cairocffi as cairo, math
S=1024
def squircle(ctx,x,y,w,h,r):
    # continuous-corner approximation (superellipse-ish) using cubic curves
    k=0.62
    ctx.new_path()
    ctx.move_to(x+r,y); ctx.line_to(x+w-r,y)
    ctx.curve_to(x+w-r*(1-k),y, x+w,y+r*(1-k), x+w,y+r)
    ctx.line_to(x+w,y+h-r)
    ctx.curve_to(x+w,y+h-r*(1-k), x+w-r*(1-k),y+h, x+w-r,y+h)
    ctx.line_to(x+r,y+h)
    ctx.curve_to(x+r*(1-k),y+h, x,y+h-r*(1-k), x,y+h-r)
    ctx.line_to(x,y+r)
    ctx.curve_to(x,y+r*(1-k), x+r*(1-k),y, x+r,y)
    ctx.close_path()
def rrect(ctx,x,y,w,h,r):
    ctx.new_path(); ctx.arc(x+w-r,y+r,r,-math.pi/2,0); ctx.arc(x+w-r,y+h-r,r,0,math.pi/2); ctx.arc(x+r,y+h-r,r,math.pi/2,math.pi); ctx.arc(x+r,y+r,r,math.pi,3*math.pi/2); ctx.close_path()
def page(ctx,x,y,w,h,fold,shadow=True):
    def path():
        ctx.new_path(); r=18
        ctx.move_to(x+r,y); ctx.line_to(x+w-fold,y); ctx.line_to(x+w,y+fold); ctx.line_to(x+w,y+h-r)
        ctx.arc(x+w-r,y+h-r,r,0,math.pi/2); ctx.line_to(x+r,y+h); ctx.arc(x+r,y+h-r,r,math.pi/2,math.pi)
        ctx.line_to(x,y+r); ctx.arc(x+r,y+r,r,math.pi,3*math.pi/2); ctx.close_path()
    return path
import sys
IOS=len(sys.argv)>1 and sys.argv[1]=='ios'
surf=cairo.ImageSurface(cairo.FORMAT_RGB24 if IOS else cairo.FORMAT_ARGB32,S,S); c=cairo.Context(surf)
X,Y,W=100,100,824
if IOS:
    c.translate(512,512); c.scale(1024/824,1024/824); c.translate(-512,-512)
    _sq=squircle
    def squircle(ctx,x,y,w,h,r):
        if w>=W-4 and x<=X+2: ctx.new_path(); ctx.rectangle(X-2,Y-2,W+4,W+4)
        else: _sq(ctx,x,y,w,h,r)
# drop shadow of the icon body
for i in (range(28,0,-1) if not IOS else []):
    c.save(); squircle(c,X- i*0.2,Y+ i*0.55,W+i*0.4,W+i*0.2,190); c.set_source_rgba(0,0,0,0.010); c.fill(); c.restore()
squircle(c,X,Y,W,W,186)
g=cairo.LinearGradient(0,Y,0,Y+W); g.add_color_stop_rgb(0,0.31,0.66,0.55); g.add_color_stop_rgb(0.55,0.20,0.50,0.41); g.add_color_stop_rgb(1,0.12,0.36,0.29)
c.set_source(g); c.fill_preserve()
# soft top sheen
c.save(); c.clip(); g2=cairo.RadialGradient(S/2,Y-120,60,S/2,Y-120,760); g2.add_color_stop_rgba(0,1,1,1,0.28); g2.add_color_stop_rgba(1,1,1,1,0); c.set_source(g2); c.paint(); c.restore()
# inner hairline
if not IOS: squircle(c,X+1.5,Y+1.5,W-3,W-3,185); c.set_source_rgba(1,1,1,0.18); c.set_line_width(3); c.stroke()
# back page
bx,by,bw,bh=318,236,420,548
c.save(); c.translate(512,512); c.rotate(math.radians(6)); c.translate(-512,-512)
p=page(c,bx+34,by+10,bw,bh,0)
for i in range(16,0,-1):
    c.save(); c.translate(0,i*1.1); p(); c.set_source_rgba(0,0.08,0.05,0.018); c.fill(); c.restore()
p(); c.set_source_rgb(0.86,0.92,0.90); c.fill(); c.restore()
# front page
fx,fy,fw,fh,fold=286,214,430,560,92
p=page(c,fx,fy,fw,fh,fold)
for i in range(22,0,-1):
    c.save(); c.translate(0,i*1.25); p(); c.set_source_rgba(0,0.06,0.04,0.022); c.fill(); c.restore()
p(); gp=cairo.LinearGradient(0,fy,0,fy+fh); gp.add_color_stop_rgb(0,1,1,1); gp.add_color_stop_rgb(1,0.95,0.965,0.96); c.set_source(gp); c.fill()
# folded corner
c.new_path(); c.move_to(fx+fw-fold,fy); c.line_to(fx+fw-fold,fy+fold-16); c.arc_negative(fx+fw-fold+16,fy+fold-16,16,math.pi,math.pi/2); c.line_to(fx+fw,fy+fold); c.close_path()
gf=cairo.LinearGradient(fx+fw-fold,fy+fold,fx+fw-fold/2,fy+fold/2); gf.add_color_stop_rgb(0,0.80,0.86,0.84); gf.add_color_stop_rgb(1,0.93,0.96,0.95); c.set_source(gf); c.fill()
# heading: green "#" + bar
green=(0.16,0.47,0.38)
c.set_source_rgb(*green); c.set_line_cap(cairo.LINE_CAP_ROUND); c.set_line_width(15)
hx,hy=fx+58,fy+86
for dx in (14,40): c.move_to(hx+dx+6,hy-28); c.line_to(hx+dx-6,hy+28); c.stroke()
for dy in (-10,12): c.move_to(hx-2,hy+dy); c.line_to(hx+62,hy+dy); c.stroke()
c.set_line_width(26); c.move_to(hx+100,hy+1); c.line_to(hx+228,hy+1); c.stroke()
# text lines with a hyphenated break look
c.set_source_rgb(0.70,0.74,0.73); c.set_line_width(17)
lines=[(0,300),(0,316),(0,270),(0,200)]
y=fy+182
for i,(a,l) in enumerate(lines):
    c.move_to(fx+58+a,y); c.line_to(fx+58+a+l,y); c.stroke(); y+=46
# a little table at the bottom
ty=y+26; c.set_line_width(4); c.set_source_rgb(*green)
c.move_to(fx+58,ty); c.line_to(fx+fw-58,ty); c.stroke()
c.set_source_rgb(0.80,0.84,0.83); c.set_line_width(3)
for k in range(1,2): c.move_to(fx+58,ty+k*44); c.line_to(fx+fw-58,ty+k*44); c.stroke()
c.set_source_rgb(0.70,0.74,0.73); c.set_line_width(13)
for k in range(2):
    yy=ty+22+k*44
    for x0,l in ((fx+64,110),(fx+214,70),(fx+300,58)): c.move_to(x0,yy); c.line_to(x0+l,yy); c.stroke()
surf.write_to_png('assets/icon-ios-1024.png' if IOS else 'assets/icon-1024.png')
