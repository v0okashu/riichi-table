/* The CSS table supplies the camera and the tile transforms. WebGL draws all
   solids on the table into a shared depth buffer. */
(async function () {
 const canvas = document.createElement('canvas');
 canvas.className = 'mesh-layer';
 canvas.setAttribute('aria-hidden', 'true');
 document.body.append(canvas);

 const gl = canvas.getContext('webgl', {alpha:true, antialias:true, premultipliedAlpha:false});
 if (!gl) return;
 // Both solid envelopes are also used by the CSS camera pins and tile placements.
 const [widthMm, heightMm, depthMm] = [20.5, 28, 13.2];
 const libraries = new Map();
 const requested = new Set();
 const root = document.documentElement;
 const readyClass = {classic:'meshes-ready',blue:'blue-meshes-ready'};
 async function loadTiles(style) {
  if (requested.has(style)) return;
  requested.add(style);
  try {
   const response = await fetch(style==='blue'?'/tiles-blue.glb':'/tiles.glb');
   if (!response.ok) throw Error('模型加载失败');
   const data = await response.arrayBuffer();
   if (gl.isContextLost()) return;
   const size = new DataView(data).getUint32(12,true);
   const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(data,20,size)));
   const buffers = doc.bufferViews.map(({target,byteOffset,byteLength}) => {
    const buffer = gl.createBuffer();
    gl.bindBuffer(target,buffer);
    gl.bufferData(target,new Uint8Array(data,28+size+byteOffset,byteLength),gl.STATIC_DRAW);
    return buffer;
   });
   libraries.set(style,{
    accessors:doc.accessors,buffers,
    meshes:new Map(doc.meshes.map(mesh=>[mesh.name,mesh.primitives[0]]))
   });
   root.classList.add(readyClass[style]);
   schedule();
  } catch(error) {console.error(error);}
 }

 function makeProgram(vertex, fragment) {
  const program = gl.createProgram();
  for (const [type,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]) {
   const shader = gl.createShader(type);
   gl.shaderSource(shader,source);
   gl.compileShader(shader);
   if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
   gl.attachShader(program,shader);
   gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  return program;
 }
 const program = makeProgram(`
  attribute vec3 position, normal;
  attribute vec4 color;
  uniform vec4 origin, axisX, axisY, axisZ;
  uniform vec3 dimensions;
  uniform vec3 light;
  uniform vec3 eye;
  uniform float brightness;
  varying vec3 pigment, surface;
  varying float heightRatio;
  void main() {
   vec3 tile = position / dimensions + .5;
   // Roll the outer shell into the bevel without moving the engraved face.
   vec2 mm = abs(position.xy)*1000.;
   vec2 shoulder = max(mm-vec2(9.53,13.28),0.);
   float edge = smoothstep(5.8,6.6,abs(position.z)*1000.);
   tile.xy -= sign(tile.xy-.5)*shoulder*edge*vec2(.010,.0075);
   gl_Position = origin + axisX * tile.x + axisY * tile.y + axisZ * tile.z;
   vec3 fillet = sign(position)*max(abs(position)*1000.-vec3(9.45,13.2,5.83),vec3(0.));
   float shell = smoothstep(.0,.24,max(shoulder.x,shoulder.y));
   surface = mix(normal,fillet/max(length(fillet),.001),.65*shell);
   pigment = color.rgb;
   heightRatio = tile.z;
  }`, `
  precision mediump float;
  uniform vec3 light, eye;
  uniform float brightness;
  varying vec3 pigment, surface;
  varying float heightRatio;
  void main() {
   vec3 n = normalize(surface);
   float diffuse = max(dot(n,light),0.);
   float highlight = max(dot(n,normalize(eye+light)),0.);
   float glaze = smoothstep(.1,.62,max(pigment.r,max(pigment.g,pigment.b)));
   float sheen = .24*pow(highlight,50.) + .025*pow(highlight,10.);
   float base = mix(.76,1.,smoothstep(.0,.65,heightRatio));
   vec3 linear = pigment * (vec3(.49,.525,.54) + vec3(.51,.48,.45)*diffuse);
   // Fill light on pale face enamel keeps upright hands legible at grazing angles.
   float enamel = smoothstep(.38,.85,min(pigment.r,min(pigment.g,pigment.b)));
   float face = smoothstep(.91,.995,heightRatio)*smoothstep(.48,.94,n.z);
   linear = mix(linear,max(linear,pigment*1.025),.90*face*enamel);
   linear += glaze * sheen * vec3(1.,.98,.92);
   gl_FragColor = vec4(pow(linear*base,vec3(1./2.2))*brightness,1.);
  }
 `);
 gl.useProgram(program);
 gl.uniform3fv(gl.getUniformLocation(program,'dimensions'), [widthMm,-heightMm,depthMm].map(mm=>mm/1000));
 const [origin, axisX, axisY, axisZ, light, brightness] = ['origin','axisX','axisY','axisZ','light','brightness'].map(name => gl.getUniformLocation(program,name));
 const dimBrightness = Number(getComputedStyle(document.documentElement).getPropertyValue('--tsumogiri-brightness'));
 const eye = gl.getUniformLocation(program,'eye');
 const attributes = ['position','normal','color'].map(name => gl.getAttribLocation(program,name));
 attributes.forEach(index => gl.enableVertexAttribArray(index));
 gl.enable(gl.DEPTH_TEST);
 gl.depthFunc(gl.LEQUAL);
 const shadowProgram = makeProgram(`
  attribute vec3 shadowVertex;
  varying float opacity;
  void main(){
   gl_Position = vec4(shadowVertex.xy, 0., 1.);
   opacity = shadowVertex.z;
  }`, `
  precision mediump float;
  varying float opacity;
  void main(){ gl_FragColor = vec4(.02,.075,.066,opacity); }
 `);
 const shadowVertex = gl.getAttribLocation(shadowProgram,'shadowVertex');
 const shadowBuffer = gl.createBuffer();

 function bind(slot, index, library) {
  const {accessors,buffers} = library;
  const accessor = accessors[index];
  gl.bindBuffer(gl.ARRAY_BUFFER, buffers[accessor.bufferView]);
  gl.vertexAttribPointer(attributes[slot], slot === 2 ? 4 : 3, accessor.componentType, !!accessor.normalized, 0, 0);
 }
 const subtract = (a, b) => a.map((value, i) => value - b[i]);
 const unit = vector => {
  const length = Math.hypot(...vector) || 1;
  return vector.map(value => value / length);
 };
 const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
 function readPins(pins) {
  return pins.map(pin => {
   const rect = pin.getBoundingClientRect();
   return [rect.x, rect.y];
  });
 }
 function drawTile(item, weights, depths, direction, width, height, view) {
  const projected = item.points.map(([x, y], i) => {
   const w = weights[i];
   return [(2*x/width - 1)*w, (1 - 2*y/height)*w, depths[i], w];
  });
  const start = projected[0];
  gl.uniform4fv(origin, start);
  gl.uniform4fv(axisX, subtract(projected[1], start));
  gl.uniform4fv(axisY, subtract(projected[2], start));
  gl.uniform4fv(axisZ, subtract(projected[4], start));
  gl.uniform3fv(light, direction);
  gl.uniform3fv(eye, view);
  gl.uniform1f(brightness, item.dimmed ? dimBrightness : 1);
  const {mesh,library} = item;
  bind(0, mesh.attributes.POSITION,library);
  bind(1, mesh.attributes.NORMAL,library);
  bind(2, mesh.attributes.COLOR_0,library);
  const indices = library.accessors[mesh.indices];
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, library.buffers[indices.bufferView]);
  gl.drawElements(gl.TRIANGLES, indices.count, indices.componentType, 0);
 }
 function tableWeights(points, flat, center) {
  // CSS perspective maps screen displacement from the camera centre to
  // displacement / w. Remove the perspective temporarily to recover w.
  const weights = points.map((point, i) => {
   const ray = subtract(point, center), lengthSquared = dot(ray, ray);
   return lengthSquared > 64 ? dot(subtract(flat[i], center), ray) / lengthSquared : null;
  });
  return weights.map((weight, i) => {
   if (weight !== null) return weight;
   // w is affine across the cuboid. Use three other corners if this
   // corner sits on the optical axis and its screen displacement is zero.
   for (const [a,b] of [[1,2],[1,4],[2,4]]) {
    const adjacent = [weights[i^a], weights[i^b], weights[i^a^b]];
    if (adjacent.every(value => value !== null)) return adjacent[0] + adjacent[1] - adjacent[2];
   }
   return 1;
  });
 }
 function hull(points) {
  const sorted = points.sort(([x,y],[otherX,otherY])=>x-otherX||y-otherY);
  const chain = list => {
   const edge = [];
   for (const p of list) {
    while (edge.length>=2) {
     const a = edge.at(-2), b = edge.at(-1);
     if ((b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0])>1e-5) break;
     edge.pop();
    }
    edge.push(p);
   }
   return edge.slice(0,-1);
  };
  return chain(sorted).concat(chain(sorted.reverse()));
 }
 function drawShadows(items, center, zoom, distance, plane, width, height) {
  // Recover the tile corners in desk coordinates, then project them onto the
  // felt or the centre tray. Soft edges expand outward on that surface.
  const cos = plane.m22;
  const tilt = plane.m23;
  const triangleVertices = [];
  for (const item of items) {
   if (item.upper) continue;
   const support = item.tray?5:0;
   const polygon = hull(item.flat.map(([x,y],i)=>{
    const flatY = (y-center[1])/zoom;
    const depth = (1-item.weights[i])*distance;
    const lift = Math.max(0,-tilt*flatY+cos*depth-support);
    return [(x-center[0])/zoom+.23*lift,cos*flatY+tilt*depth+.27*lift];
   }));
   if (polygon.length<3) continue;
   const middle = [0,1].map(axis=>polygon.reduce((sum,p)=>sum+p[axis],0)/polygon.length);
   const project = ([x,y],alpha)=>{
    const w = 1-(tilt*y+cos*support)/distance;
    return [2*(center[0]+zoom*x/w)/width-1,1-2*(center[1]+zoom*(cos*y-tilt*support)/w)/height,alpha];
   };
   const inner = polygon.map(p=>project(p,.32));
   const outer = polygon.map(p=>{
    const outward = unit(subtract(p,middle));
    return project(p.map((value,i)=>value+outward[i]*6),0);
   });
   for(let i=0;i<polygon.length;i++){
    const j=(i+1)%polygon.length;
    if(i>1) triangleVertices.push(...inner[0],...inner[i-1],...inner[i]);
    triangleVertices.push(...inner[i],...inner[j],...outer[i],...outer[i],...inner[j],...outer[j]);
   }
  }
  if(!triangleVertices.length)return;
  gl.useProgram(shadowProgram);
  gl.bindBuffer(gl.ARRAY_BUFFER,shadowBuffer);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(triangleVertices),gl.STREAM_DRAW);
  gl.enableVertexAttribArray(shadowVertex);
  gl.vertexAttribPointer(shadowVertex,3,gl.FLOAT,false,0,0);
  gl.disable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  gl.drawArrays(gl.TRIANGLES,0,triangleVertices.length/3);
  gl.disable(gl.BLEND);
  gl.enable(gl.DEPTH_TEST);
  gl.useProgram(program);
 }
 function drawTable(items, camera, width, height, dpr) {
  if (!items.length) return;
  const bounds = camera.getBoundingClientRect();
  const center = [bounds.x + bounds.width/2, bounds.y + bounds.height/2];
  const zoom = bounds.width / camera.offsetWidth;
  const distance = parseFloat(getComputedStyle(camera).perspective);
  const previous = camera.style.perspective;
  camera.style.perspective = 'none';
  try {
   for (const item of items) item.flat = readPins(item.pins);
  } finally {
   camera.style.perspective = previous;
  }

  const viewport = camera.parentElement.getBoundingClientRect();
  const left = Math.max(0, Math.floor(viewport.left*dpr));
  const bottom = Math.max(0, Math.floor((height-viewport.bottom)*dpr));
  const right = Math.min(canvas.width, Math.ceil(viewport.right*dpr));
  const top = Math.min(canvas.height, Math.ceil((height-viewport.top)*dpr));
  gl.enable(gl.SCISSOR_TEST);
  gl.scissor(left, bottom, Math.max(0,right-left), Math.max(0,top-bottom));
  for(const item of items)item.weights=tableWeights(item.points,item.flat,center);
  const plane=new DOMMatrixReadOnly(getComputedStyle(camera.firstElementChild).transform);
  drawShadows(items,center,zoom,distance,plane,width,height);
  for (const item of items) {
   const {weights} = item;
   const axis = i => {
    const [x,y] = subtract(item.flat[i],item.flat[0]);
    return unit([x/zoom, y/zoom, (weights[0]-weights[i])*distance]);
   };
   const axes=[axis(1),axis(2).map(v=>-v),axis(4)];
   const local = vector => unit(axes.map(a=>dot(a,vector)));
   const direction=local([-.36,-.72,.68]);
   const view=local([(center[0]-item.flat[0][0])/zoom,(center[1]-item.flat[0][1])/zoom,distance*weights[0]]);
   drawTile(item, weights, weights.map(w => 2*(w-1)), direction, width, height,view);
  }
  gl.disable(gl.SCISSOR_TEST);
 }
 function drawInterfaceTile(item, width, height) {
  // The independent preview and form controls have their own CSS cameras.
  const p = item.points;
  const x = subtract(p[1],p[0]).map(v => v/widthMm);
  const y = subtract(p[0],p[2]).map(v => v/heightMm);
  const z = subtract(p[4],p[0]).map(v => v/depthMm);
  const area = (a,b) => a[1]*b[0] - a[0]*b[1];
  const normal = unit([area(y,z),area(z,x),area(x,y)]);
  const direction = unit([normal[0]-.3, normal[1]+.4, normal[2]+.1]);
  const depth = p.map((_,i) => -.022 * dot([i&1 ? widthMm : 0, i&2 ? -heightMm : 0, i&4 ? depthMm : 0], normal));
  gl.clear(gl.DEPTH_BUFFER_BIT);
  drawTile(item, p.map(() => 1), depth, direction, width, height,normal);
 }

 let queued = false;
 function draw() {
  queued = false;
  const width = innerWidth, height = innerHeight, dpr = Math.min(devicePixelRatio,2);
  const pixelWidth = Math.round(width*dpr), pixelHeight = Math.round(height*dpr);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
   canvas.width = pixelWidth;
   canvas.height = pixelHeight;
  }
  gl.viewport(0,0,pixelWidth,pixelHeight);
  gl.clearColor(0,0,0,0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

  const camera = document.querySelector('#room:not([hidden]) .camera,#replay:not([hidden]) .camera');
  const table = [], controls = [];
  for (const tile of document.querySelectorAll('.block[data-model]')) {
   const bounds = tile.getBoundingClientRect();
   if (!bounds.width || bounds.bottom < 0 || bounds.top > height || bounds.right < 0 || bounds.left > width) continue;
   const style = tileStyle(tile);
   if (!requested.has(style)) loadTiles(style);
   const library = libraries.get(style);
   const mesh = library?.meshes.get(tile.dataset.model);
   if (!mesh) continue;
   const pins = Array.from(tile.querySelectorAll('.pin'));
   if (pins.length !== 8) continue;
   const target = camera?.contains(tile) ? table : controls;
   target.push({mesh,library,style,pins,points:readPins(pins),dimmed:tile.closest('.tsumogiri')!==null,
    upper:Boolean(tile.closest('.dead-top')),tray:Boolean(tile.closest('.dead-stack'))});
  }
  drawTable(table,camera,width,height,dpr);
  for (const item of controls) drawInterfaceTile(item,width,height);
 }
 function schedule() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(draw);
 }
 new MutationObserver(schedule).observe(document.body, {childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});
 document.addEventListener('riichi-tile-style',schedule);
 document.fonts.addEventListener('loadingdone',schedule);
 document.addEventListener('toggle',schedule,true);
 for (const event of ['resize','scroll','pointerover','pointerout']) window.addEventListener(event,schedule,true);
 canvas.addEventListener('webglcontextlost', () => root.classList.remove(...Object.values(readyClass)));
 schedule();
})().catch(console.error);
