// Draw the box in the same coordinate system, ink and line weight as the nearby particles.
type Point = [number, number]

export function parcelMesh(ctx: CanvasRenderingContext2D, points: Point[], x:number, y:number,
  radius:number, phase:number, open:number, opacity:number) {
  const rise = open*open*(3-2*open)
  const r = radius*(1+.16*rise)
  const skew = .09+.09*Math.sin(phase)
  const left:Point = [-1,-.34]
  const right:Point = [1,-.34]
  const front:Point = [skew,.07]
  const back:Point = [-skew,-.75]
  const base:Point[] = [[-1,.52],[skew,.93],[1,.52]]
  const edge = .24+.29*rise
  const pin = .42+.29*rise
  ctx.save()
  ctx.translate(x,y)
  ctx.lineJoin = ctx.lineCap = 'round'
  ctx.lineWidth = .75

  function line(alpha:number, ...vertices:Point[]) {
    ctx.globalAlpha = alpha*opacity
    ctx.beginPath()
    ctx.moveTo(vertices[0][0]*r,vertices[0][1]*r)
    for(let i=1;i<vertices.length;i++) ctx.lineTo(vertices[i][0]*r,vertices[i][1]*r)
    ctx.stroke()
  }
  function node([px,py]:Point, alpha=pin) {
    ctx.globalAlpha = alpha*opacity
    ctx.fillRect(px*r-1,py*r-1,2.2,2.2)
  }

  // Let nearby particles share a strand with the nearest corner. Fade at both ends of the range.
  for(const [px,py] of points) {
    const dx=px-x, dy=py-y
    const distance=Math.hypot(dx,dy)
    if(distance<r*1.3 || distance>110) continue
    const anchor = dy < -Math.abs(dx) ? back : dy > Math.abs(dx) ? base[1] :
      dx<0 ? (dy<0?left:base[0]) : (dy<0?right:base[2])
    const fade = Math.min(1,(distance-r*1.3)/15)*(1-distance/110)
    line(.20*fade*(1-rise),anchor,[dx/r,dy/r])
  }

  if(rise<1) {
    line(edge*(1-rise),left,back,right)
    node(back,pin*(1-rise))
    line(.19*(1-rise),[(skew-1)/2,-.135],[(1-skew)/2,-.545])
  }
  if(rise>0) {
    // The head rises from behind the front edges. Clip the strokes, leaving the paper visible.
    ctx.save()
    ctx.beginPath()
    ctx.moveTo(-r,-2*r)
    ctx.lineTo(-r,left[1]*r)
    ctx.lineTo(front[0]*r,front[1]*r)
    ctx.lineTo(r,right[1]*r)
    ctx.lineTo(r,-2*r)
    ctx.clip()
    const cy=.32-.84*rise+.04*Math.sin(phase*4)
    const head:Point[]=[]
    for(let i=0;i<=16;i++) {
      const angle=i*Math.PI/8
      head.push([.70*Math.cos(angle),cy+.70*Math.sin(angle)])
    }
    line(.59*rise,...head)
    for(const index of [0,8,10,12,14]) node(head[index],.72*rise)
    ctx.lineWidth=Math.max(1.5,r*.108)
    const blink = Math.min(1,Math.abs((phase*2 % 4)-2)*12)
    for(const ex of [-.19,.19]) {
      const ey=cy-ex*.26
      line(.97*rise,[ex-.04*blink,ey-.14*blink],[ex+.04*blink,ey+.14*blink])
    }
    ctx.restore()

    for(const corner of [left,right]) {
      const dx=corner[0]*.27*rise, dy=.22*rise
      const tip:Point=[corner[0]+dx,corner[1]+dy]
      line(.46*rise,corner,tip,[front[0]+dx,front[1]+dy],front)
      node(tip,.62*rise)
    }
  }
  line(edge,left,...base,right,front,left)
  line(edge,front,base[1])
  for(const vertex of [left,right,front,...base]) node(vertex)
  ctx.restore()
}
