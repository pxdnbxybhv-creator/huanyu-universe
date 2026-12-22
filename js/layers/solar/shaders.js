// 太阳系图层 GLSL。行星着色器统一在“行星半径 = 1、世界朝向、行星中心为原点”的空间里计算。
import { NOISE, SPRITE, POINT } from '../../core/glsl.js';

const HEAD = /* glsl */`precision highp float;precision highp int;\n`;

// 单次散射大气（瑞利 + 少量米氏）。标高为看得清而放大，竖直光学厚度保持真实 → 颜色正确。
const ATMO = /* glsl */`
uniform vec3 uTau;uniform float uMie,uH,uTop;
float chap(float X,float h,float c){
  float s=sqrt(X+h);
  if(c>=0.)return s/(s*c+1.)*exp(-h);
  float x0=sqrt(max(1.-c*c,0.))*(X+h),c0=sqrt(x0);
  return min(2.*c0*exp(min(X-x0,20.))-s/(1.-s*c)*exp(-h),1e4);
}
// 沿 ro+rd*t, t∈[a,b] 积分。ground=1：从地面端向外、近地加密；否则从近到远。返回 rgb=内散射，w=绿光透过率
vec4 atmo(vec3 ro,vec3 rd,float a,float b,vec3 sun,float ground,int N){
  float X=1./uH,L=b-a,od=0.,mu=dot(rd,sun);vec3 sc=vec3(0.);vec3 bt=uTau+uMie+uTau.b*vec3(.05,.10,.008);   // 末项：臭氧吸收黄绿光 → 暮光偏蓝紫而不是青
 
  float pr=.0597*(1.+mu*mu),g=.76,pm=.0796*(1.-g*g)/pow(1.+g*g-2.*g*mu,1.5),sg=ground>.5?1.:-1.;
  vec3 ph=uTau*pr+uMie*pm;float n=float(N);
  for(int i=0;i<24;i++){
    if(i>=N)break;
    float u=(float(i)+.5)/n,s=ground>.5?1.-u*u:u,w=ground>.5?2.*u/n:1./n;
    vec3 p=ro+rd*(a+L*s);float r=length(p),h=max(r-1.,0.)*X,d=exp(-h)*L*w*X;
    sc+=exp(-bt*(chap(X,h,dot(p,sun)/r)-sg*(od+d*.5)))*ph*d;od+=d;
  }
  if(ground>.5)sc*=exp(-bt*od);
  return vec4(sc*3.14159,exp(-bt.g*od));
}
vec2 hitSphere(vec3 ro,vec3 rd,float R){float b=dot(ro,rd),c=dot(ro,ro)-R*R,h=b*b-c;if(h<0.)return vec2(1.,-1.);h=sqrt(h);return vec2(-b-h,-b+h);}
`;

const ECLIPSE = /* glsl */`
uniform vec4 occ[4];uniform float sunA;   // 遮挡天体（行星半径单位）与太阳角半径
float eclipse(vec3 p,vec3 sun){
  float k=1.;
  for(int i=0;i<4;i++){float r=occ[i].w;if(r<=0.)continue;vec3 q=occ[i].xyz-p;float t=dot(q,sun);if(t<=0.)continue;
    float d=length(q-sun*t),pen=t*sunA,m=min(1.,(r*r)/(pen*pen));k*=1.-m*(1.-smoothstep(abs(r-pen)*.98,r+pen,d));}
  return k;
}`;

export const BODY_VS = /* glsl */`
uniform float uR;uniform vec3 uShape;varying vec3 vP,vN,vO;varying vec2 vUv;
void main(){vO=position;vUv=uv;mat3 m=mat3(modelMatrix);vP=m*position/uR;vN=m*(NRM/(uShape*uShape));
gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`;
export const bodyVS = (rock) => HEAD + BODY_VS.replace('NRM', rock ? 'normal*uShape' : 'position');

// —— 地球 ——
export const EARTH_FS = HEAD + NOISE + ATMO + ECLIPSE + /* glsl */`
uniform sampler2D tDay,tAux,tNrm;uniform vec3 sun,cam,pole;uniform float fade,detail,ready,time;
varying vec3 vP,vN,vO;varying vec2 vUv;
void main(){
  vec3 N=normalize(vN),Vv=cam-vP;float dist=length(Vv);vec3 V=Vv/dist;
  vec3 E=normalize(cross(pole,N)+1e-5),U=cross(N,E);float cl=max(length(cross(pole,N)),.05);
  float mu0=dot(N,sun),mu=clamp(dot(N,V),0.,1.);
  vec3 day=texture2D(tDay,vUv).rgb,aux=texture2D(tAux,vUv).rgb,nt=texture2D(tNrm,vUv).xyz*2.-1.;
  float ocean=aux.b;
  // 云：近看时用噪声补细节
  float c=aux.r,ns=0.;
  if(detail>.01){vec3 q=vec3(dot(vO,vec3(.36,.48,-.8)),dot(vO,vec3(-.8,.6,0.)),dot(vO,vec3(.48,.64,.6)));ns=(fbm(q*70.+fbm(q*23.)*2.)*.62+fbm(q*210.)*.38-.47)*detail;c=clamp(c+ns*1.05*smoothstep(.05,.4,c)*(1.-c*.7),0.,1.);}
  float cloud=smoothstep(.10,.92,c);
  // 云影：沿太阳方向偏移采样
  vec3 st=sun-N*mu0;vec3 off=st*(.0045/max(mu0,.22));
  float cs=texture2D(tAux,vUv+vec2(dot(off,E)/(6.28318*cl),dot(off,U)/3.14159)).r;
  float shadow=1.-.62*smoothstep(.15,.9,cs)*smoothstep(0.,.2,mu0);
  // 地形起伏
  vec3 Nl=normalize(N+(E*nt.x+U*nt.y)*(1.-ocean));
  float ecl=eclipse(vP,sun);
  // 太阳光穿过大气的红化
  float o=chap(1./uH,0.,mu0);vec3 Ts=exp(-uTau*(min(o,60.)-1.)*.85);
  vec3 L=Ts*ecl*2.10;
  // 陆地与海洋
  float lum=dot(day,vec3(.3,.59,.11));
  vec3 land=max(mix(vec3(lum),day,.90),0.)*1.02;
  float turb=vnoise(vO*7.)*.5+vnoise(vO*19.)*.5;
  vec3 sea=mix(vec3(.0030,.0105,.030),vec3(.005,.022,.044),turb*(.35+.65*(1.-abs(dot(N,pole)))));
  sea+=day*vec3(.30,.55,.42)*smoothstep(.02,.16,lum);                                 // 浅海、珊瑚礁的青蓝
  vec3 alb=mix(land,sea,ocean);
  vec3 col=alb*max(dot(Nl,sun),0.)*shadow*L;
  // 海面高光（GGX，粗糙海浪）+ 菲涅尔
  vec3 H=normalize(V+sun);float nh=clamp(dot(N,H),0.,1.),vh=clamp(dot(V,H),0.,1.),a2=mix(.05,.016,turb);a2*=1.;
  float dn=nh*nh*(a2-1.)+1.,D=a2/(3.14159*dn*dn),F=.02+.98*pow(1.-vh,5.),nl=max(mu0,0.);
  float spec=D*F*nl/(4.*max(mix(mu*nl,1.,.10),.04))*3.14159;
  col+=L*vec3(1.,.95,.86)*min(spec,4.)*ocean*shadow*.62;
  // 云层：略带自阴影，晨昏线处被染红
  float cm=max(mu0,0.),relief=clamp((c-cs)*1.5*smoothstep(.85,.1,mu0)+1.,.55,1.4);
  vec3 cc=vec3(.80,.83,.87)*pow(cm,.82)*relief*L*1.02;
  // 夜面：城市灯光 + 极弱的气辉
  float night=smoothstep(.06,-.16,mu0);
  float city=aux.g;city=city*city*2.6+city*.16;
  float tw=.86+.14*hash13(floor(vO*900.));
  vec3 lights=vec3(1.,.62,.27)*city*2.6*tw*night;
  col+=lights*(1.-ocean*.55);
  col+=night*(alb*.022+vec3(.0010,.0022,.0050));
  col=mix(col,cc+lights*.22+night*vec3(.0080,.0105,.0155),cloud*.96);
  // 极光椭圆带（以地磁极为中心约 23°，平均位置示意）
  float mc=abs(dot(vO,vec3(.0481,.9869,.1543)));
  if(mc>.82&&night>0.){float an=acos(min(mc,1.)),w=vnoise(vO*9.+vec3(time*.03,0.,time*.02)),b=exp(-pow(abs(an-.385-.05*(w-.5))/.034,2.));
    float ray=vnoise(vec3(vO.xz*70.,time*.12))*.6+vnoise(vec3(vO.xz*190.,time*.2))*.4;col+=vec3(.10,.85,.42)*b*(.02+.17*ray*ray*w*w*3.)*night*.55;}
  // 空气透视
  vec2 h=hitSphere(cam,-V,uTop);float t0=max(h.x,0.);
  vec4 A=atmo(cam,-V,min(t0,dist-1e-4),dist,sun,1.,10);
  col=col*mix(vec3(1.),vec3(A.w),vec3(.55,.8,1.))+A.rgb*1.30*mix(.3,1.,ecl);
  gl_FragColor=vec4(col*fade*mix(.0,1.,ready),1.);
}`;

export const ATMO_VS = HEAD + /* glsl */`uniform float uR;varying vec3 vP;void main(){vP=mat3(modelMatrix)*position/uR;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`;
export const ATMO_FS = HEAD + ATMO + ECLIPSE + /* glsl */`
uniform vec3 sun,cam;uniform float fade,gain;varying vec3 vP;
void main(){
  vec3 rd=normalize(vP-cam);vec2 h=hitSphere(cam,rd,uTop);if(h.y<=h.x)discard;
  vec2 g=hitSphere(cam,rd,.9985);if(g.y>g.x&&g.x>0.)discard;
  float a=max(h.x,0.);
  vec4 A=atmo(cam,rd,a,h.y,sun,0.,20);
  vec3 m=cam+rd*(a+h.y)*.5;
  gl_FragColor=vec4(A.rgb*gain*fade*mix(.25,1.,eclipse(m,sun)),(1.-A.w)*fade);
}`;

// —— 通用天体 ——
export const BODY_FS = HEAD + NOISE + ECLIPSE + /* glsl */`
uniform sampler2D tMap,tRing,tNrm;uniform vec3 sun,cam,pole,tint,umbra;uniform vec2 px,ringR;
uniform float fade,ready,gas,bump,sat,rough,detail,haze,mapK,uS;uniform vec3 hazeC;
varying vec3 vP,vN,vO;varying vec2 vUv;
float lumAt(vec2 u){vec3 c=texture2D(tMap,u).rgb;return dot(c,vec3(.33));}
void main(){
  vec3 N=normalize(vN),V=normalize(cam-vP);
  vec3 E=normalize(cross(pole,N)+1e-5),U=cross(N,E);
  vec3 Nl=N,alb;
  #if defined(MOON)
    vec3 t=texture2D(tMap,vUv).rgb;vec2 n=t.rg*2.-1.;
    Nl=normalize(N+(E*n.x+U*n.y)*1.25);alb=tint*pow(max(t.b,0.),1.9);
  #elif defined(ROCK)
    float f=fbm(vO*5.3),g=fbm(vO*19.+f*2.),k=vnoise(vO*70.);
    alb=tint*(.62+.5*f+.26*g+.12*k);
    float e=.02;vec3 gd=vec3(fbm((vO+vec3(e,0,0))*19.+f*2.),fbm((vO+vec3(0,e,0))*19.+f*2.),fbm((vO+vec3(0,0,e))*19.+f*2.))-g;
    Nl=normalize(N-gd*rough*3.);
  #else
    vec3 t=mix(vec3(.55),texture2D(tMap,vUv).rgb,mapK);float l=dot(t,vec3(.3,.59,.11));alb=mix(tint*.35,mix(vec3(l),t,sat)*tint,ready);
    #ifdef NRM
    vec2 nm=texture2D(tNrm,vUv).rg*2.-1.;Nl=normalize(N+E*nm.x+U*nm.y);
    #endif
    if(bump>0.){float l0=lumAt(vUv);Nl=normalize(N+(E*(l0-lumAt(vUv+vec2(px.x,0.)))+U*(l0-lumAt(vUv+vec2(0.,px.y))))*bump);}
    if(detail>.01&&gas<.5)alb*=1.+(fbm(vO*140.)-.47)*.55*detail;
  #endif
  float mu0=dot(Nl,sun),g0=dot(N,sun),mu=clamp(dot(N,V),.001,1.),lit=max(mu0,0.)*smoothstep(-.02,.03,g0);
  float b;
  if(gas>.5){lit=max(g0,0.);b=pow(lit,.92)*pow(mu,.18)*1.06;}                      // 气态行星：Minnaert 临边昏暗
  else b=mix(lit,2.*lit/(lit+mu+.02),.55);                                          // 无大气天体：Lommel–Seeliger，满相时平坦
  float ec=eclipse(vP,sun);
  #ifdef RING
    float dn=dot(sun,pole),t2=-dot(vP,pole)/dn;
    if(t2>0.){float r=length(vP+sun*t2);float u=(r-ringR.x)/(ringR.y-ringR.x);if(u>0.&&u<1.)ec*=1.-.88*texture2D(tRing,vec2(u,.5)).a;}
  #endif
  vec3 col=alb*b*uS*mix(umbra,vec3(1.),ec);
  if(gas>.5)col=mix(col,col*vec3(1.,.86,.72),smoothstep(.45,.0,g0)*.5);
  col+=hazeC*haze*pow(1.-mu,3.)*smoothstep(-.15,.5,g0)*ec;
  gl_FragColor=vec4(col*fade,1.);
}`;

// —— 行星环 ——
export const RING_VS = HEAD + /* glsl */`uniform float uR;varying vec3 vP;void main(){vP=mat3(modelMatrix)*position/uR;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`;
export const RING_FS = HEAD + /* glsl */`
uniform sampler2D tRing;uniform vec3 sun,cam,pole,tint;uniform vec2 ringR;uniform float fade,flat_,ready,gain,eqR;varying vec3 vP;
void main(){
  float r=length(vP),u=(r-ringR.x)/(ringR.y-ringR.x);if(u<0.||u>1.)discard;
  vec4 t=texture2D(tRing,vec2(u,.5));float a=t.a;vec3 V=normalize(cam-vP);
  float ds=dot(sun,pole),dv=dot(V,pole),same=step(0.,ds*dv),as=abs(ds);
  float av=1.-pow(1.-min(a,.985),1./max(sqrt(abs(dv)),.25)*.75);                   // 斜看更厚
  float ph=clamp(.5+.5*dot(V,sun),0.,1.);                                                         // 1=冲
  float front=(.50+.42*pow(ph,2.)+.35*pow(ph,24.))*smoothstep(-.02,.22,as+.06);
  float back=(a*(1.-a)*2.6+.05*a)*.62+pow(1.-ph,6.)*a*.5;                           // 背光面：透射，半透明处最亮
  // 行星本影（椭球 → 沿极轴拉伸成球）
  vec3 q=vP,s=sun;float k=1./flat_-1.;q+=pole*dot(q,pole)*k;s+=pole*dot(s,pole)*k;s=normalize(s);
  float tt=-dot(q,s),d=length(q+s*tt)/eqR,sh=tt<0.?1.:smoothstep(.985,1.02,d);if(dot(q,sun)>0.)sh=1.;
  vec3 rc=t.rgb*t.rgb;rc=mix(vec3(dot(rc,vec3(.33))),rc,.55);vec3 col=rc*tint*4.2*mix(back,front,same)*sh*gain;
  gl_FragColor=vec4(col*av*fade*ready,av*fade*ready);
}`;

// —— 太阳 ——
export const SUN_VS = HEAD + /* glsl */`varying vec3 vO,vN;varying vec3 vW;void main(){vO=position;vN=mat3(modelMatrix)*position;vec4 w=modelMatrix*vec4(position,1.);vW=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}`;
export const SUN_FS = HEAD + NOISE + /* glsl */`
uniform float time,fade,lod,gain;varying vec3 vO,vN,vW;
// 细胞状噪声：对流米粒（亮胞、暗边）
float cell(vec3 x,float tt){vec3 i=floor(x),f=fract(x);float a=9.,b=9.;
  for(int k=0;k<27;k++){vec3 g=vec3(float(k%3),float((k/3)%3),float(k/9))-1.;vec3 o=vec3(hash13(i+g),hash13(i+g+31.7),hash13(i+g+77.3));o=.5+.38*sin(tt+6.283*o);
    vec3 r=g+o-f;float d=dot(r,r);if(d<a){b=a;a=d;}else if(d<b)b=d;}
  return sqrt(b)-sqrt(a);}
void main(){
  vec3 N=normalize(vN),V=normalize(-vW);float mu=clamp(dot(N,V),0.,1.);
  float g=.5,sp=0.,fac=0.;
  if(lod>.02){
    vec3 w=vO+.012*vec3(vnoise(vO*30.+time*.05),vnoise(vO*30.+9.),vnoise(vO*30.+23.));
    g=mix(smoothstep(.02,.45,cell(w*58.,time*.35)),fbm(w*34.+vec3(0,time*.05,0))*1.05,.45);
    float big=fbm(vO*5.+vec3(0,0,time*.006)),lat=abs(vO.y);
    float band=smoothstep(.62,.45,lat)*smoothstep(.06,.18,lat);                       // 黑子活动带（纬度约 5–35°）
    float act=smoothstep(.56,.74,vnoise(vO*3.7+13.))*band,sn=vnoise(vO*15.+5.)*.62+vnoise(vO*34.)*.30+vnoise(vO*95.)*.08;  // 活动区里的小黑子群
    sp=act*(.50*smoothstep(.60,.635,sn)+.42*smoothstep(.675,.70,sn));fac=act*smoothstep(.40,.62,vnoise(w*24.+3.));
    g=mix(.62,.58+(g-.5)*.72+(big-.47)*.8,lod);
  }
  // 临边昏暗（Eddington 近似，蓝光更陡 → 边缘偏橙红）
  vec3 ld=vec3(pow(mu,.38),pow(mu,.62),pow(mu,.95));ld=mix(vec3(.30,.20,.10),vec3(1.),ld);
  vec3 col=mix(vec3(1.,.86,.62),vec3(1.,.66,.28),lod)*ld*(.35+g*1.05);
  col*=1.-sp*lod;col+=vec3(1.,.74,.42)*fac*(1.-sp)*(.10+.55*(1.-mu))*lod;
  gl_FragColor=vec4(col*gain*fade,1.);
}`;
// 日冕 + 星光辉光：屏幕对齐的方片，uv 以设备像素计
export const GLOW_VS = HEAD + /* glsl */`uniform float half_,focal;uniform vec2 res;varying vec2 q;void main(){q=position.xy*half_;vec4 c=projectionMatrix*modelViewMatrix*vec4(0.,0.,0.,1.);c.xy+=position.xy*half_*2./res*c.w;gl_Position=c;}`;
export const GLOW_FS = HEAD + NOISE + /* glsl */`
uniform float Rpx,half_,corona,star,starR,fade,time;uniform vec2 axis;varying vec2 q;
void main(){
  float r=length(q),e=r/half_;if(e>1.)discard;float edge=(1.-e*e);edge*=edge;vec3 c=vec3(0.);
  if(corona>0.){
    float s=r/Rpx;vec2 d=q/max(r,1e-3);float al=abs(dot(d,axis));                    // 日冕：赤道流束长、两极羽状
    float n=vnoise(vec3(d*2.6,time*.02+s*.12))*.6+vnoise(vec3(d*8.,s*.25+7.))*.4;
    float st=mix(1.25,.55,al)*(.45+1.1*n);
    float k=max(s,1.);c+=vec3(1.,.90,.76)*corona*(.42*pow(k,-5.5)+.105*st*pow(k,-2.35));
    c+=vec3(1.,.42,.22)*corona*.55*exp(-max(s-1.,0.)*55.);                           // 色球薄层
  }
  c+=vec3(1.,.86,.66)*star*(exp(-r*r/(starR*starR))*2.2+.16/(1.+pow(r/(starR*1.7),2.3)));
  gl_FragColor=vec4(c*edge*fade,1.);
}`;

// —— 轨道带 ——  t∈[0,1] 从天体当前位置沿轨道向后
export const ORBIT_VS = HEAD + /* glsl */`
attribute vec2 ts;uniform vec3 P,Q;uniform float a,b,E0,width;uniform vec2 res;varying float vs,vt;
vec3 rel(float d){float m=E0+d*.5,s=2.*sin(d*.5);return P*(-a*sin(m)*s)+Q*(b*cos(m)*s);}
void main(){
  float d=-6.2831853*ts.x*ts.x*sign(1.);vec3 p=rel(d);vec3 tg=-P*a*sin(E0+d)+Q*b*cos(E0+d);
  vec4 v=modelViewMatrix*vec4(p,1.);vec3 T=mat3(modelViewMatrix)*tg;
  vec2 n=T.xy*(-v.z)+v.xy*T.z;n=length(n)>0.?normalize(vec2(-n.y,n.x)):vec2(0.);
  vec4 c=projectionMatrix*v;c.xy+=n*ts.y*width*2./res*c.w;vs=ts.y;vt=ts.x*ts.x;gl_Position=c;
}`;
export const ORBIT_FS = HEAD + /* glsl */`
uniform vec3 color;uniform float amp,tail;varying float vs,vt;
void main(){float k=1.-abs(vs);k=k*k*(3.-2.*k);float f=mix(pow(max(1.-vt,0.),2.2),1.,tail);gl_FragColor=vec4(color*amp*k*f,1.);}`;

// —— 探测器航迹 ——
export const TRAIL_VS = HEAD + /* glsl */`
attribute vec4 tan_;attribute float side;uniform float width;uniform vec2 res;varying float vs,vT;
void main(){vec4 v=modelViewMatrix*vec4(position,1.);vec3 T=mat3(modelViewMatrix)*tan_.xyz;vec2 n=T.xy*(-v.z)+v.xy*T.z;n=length(n)>0.?normalize(vec2(-n.y,n.x)):vec2(0.);
vec4 c=projectionMatrix*v;c.xy+=n*side*width*2./res*c.w;vs=side;vT=tan_.w;gl_Position=c;}`;
export const TRAIL_FS = HEAD + /* glsl */`
uniform vec3 color;uniform float amp,now,span;varying float vs,vT;
void main(){float q=now-vT;if(q<0.)discard;float k=1.-abs(vs);k=k*k*(3.-2.*k);gl_FragColor=vec4(color*amp*k*mix(.18,1.,exp(-q/span)),1.);}`;

// —— 小天体：顶点着色器解开普勒方程 ——
export const SMALL_VS = HEAD + POINT + /* glsl */`
attribute vec4 aq,ael;uniform float t,focal,pr,fade,ampIn,ampOut;varying vec3 vc;
vec3 rot(vec4 q,vec3 v){return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v);}
void main(){
  float a=exp(mix(-1.2039728,7.6009025,ael.x)),e=ael.y,n=.01720209895*pow(a,-1.5);
  float M=ael.z*6.28318531+mod(n*t,6.28318531);M=mod(M+3.14159265,6.28318531)-3.14159265;
  float E=e<.8?M+e*sin(M):sign(M)*3.1415926;
  for(int i=0;i<6;i++)E-=(E-e*sin(E)-M)/(1.-e*cos(E));
  vec4 q=normalize(aq);float x=a*(cos(E)-e),y=a*sqrt(1.-e*e)*sin(E);
  vec3 p=rot(q,vec3(1,0,0))*x+rot(q,vec3(0,1,0))*y;
  vec4 v=modelViewMatrix*vec4(p,1.);gl_Position=projectionMatrix*v;
  float cs=floor(ael.w*65535.+.5),s=floor(cs/256.),c=cs-s*256.;s/=255.;
  float r=length(p),sz=(c>4.5&&c<5.5)?.0052*r:c>5.5?.0040*r:c>3.5?.0028*(.6+.4*r):.0036*r;
  float g,px=min(sz*(.40+1.25*s*s*s)*focal/max(-v.z,1e-6),(1.45+1.15*s)*pr);gl_PointSize=pointPx(px,1.35*pr,g);
  vec3 k=c<.5?vec3(1.,.80,.60):c<1.5?vec3(.95,.82,.68):c<2.5?vec3(.80,.80,.80):c<3.5?vec3(.86,.68,.55):c<4.5?vec3(1.,.66,.42):c<5.5?vec3(.78,.80,.92):c<6.5?vec3(.86,.62,.50):vec3(.58,.86,.92);
  if(c>4.5&&c<5.5)k=mix(vec3(.95,.62,.48),vec3(.66,.80,1.),fract(s*7.3+e*5.));        // 海外天体从很红到中性蓝灰都有
  vc=k*g*fade*(.12+.44*s*s)*(c>4.5?ampOut:ampIn);
}`;
export const DOT_FS = HEAD + SPRITE + /* glsl */`varying vec3 vc;void main(){gl_FragColor=vec4(vc*softDot(gl_PointCoord)*1.6,1.);}`;

// —— 天体光点（太小看不出圆面时）——
export const GLINT_VS = HEAD + /* glsl */`attribute vec4 col;attribute float size;varying vec4 vc;void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_PointSize=size;vc=col;}`;
export const GLINT_FS = HEAD + /* glsl */`varying vec4 vc;void main(){vec2 q=gl_PointCoord*2.-1.;float r2=dot(q,q);if(r2>1.||vc.a<=0.)discard;gl_FragColor=vec4(vc.rgb*vc.a*(exp(-r2*9.)*1.6+.12*(1.-r2)*(1.-r2)),1.);}`;

// —— 日球层 ——
export const HELIO_VS = HEAD + /* glsl */`varying vec3 vP,vO,vNn;void main(){vO=position;vNn=normalMatrix*normal;vec4 v=modelViewMatrix*vec4(position,1.);vP=v.xyz;gl_Position=projectionMatrix*v;}`;
export const HELIO_FS = HEAD + NOISE + /* glsl */`
uniform vec3 color;uniform float amp,time,scale;varying vec3 vP,vO,vNn;
void main(){vec3 N=normalize(vNn),V=normalize(-vP);float f=1.-abs(dot(N,V));vec3 q=vO*scale;
  float n=fbm(q*3.+vec3(time*.02,0.,0.)),fil=pow(max(1.-abs(fbm(q*6.+n*1.5)*2.-1.),0.),6.);
  float tail=smoothstep(3.1,1.2,length(q));
  gl_FragColor=vec4(color*amp*(pow(max(f,0.),3.2)*(.55+.6*n)+.035*fil+.008)*tail,1.);}`;

// —— 奥尔特云 / 彗星 ——
export const OORT_VS = HEAD + POINT + /* glsl */`attribute float s;uniform float focal,pr,fade;varying vec3 vc;void main(){vec4 v=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*v;float r=length(position),g;
float px=min(r*.0032*(.6+.5*s)*focal/-v.z,1.7*pr);gl_PointSize=pointPx(px,1.25*pr,g);vc=vec3(.50,.70,1.)*g*fade*(.055+.075*s);}`;
export const TAIL_VS = HEAD + /* glsl */`
uniform vec3 dir;uniform float len;varying vec2 q;void main(){q=position.xy;vec4 v=modelViewMatrix*vec4(0.,0.,0.,1.);vec3 D=normalize(mat3(viewMatrix)*dir);
vec3 S=normalize(cross(D,normalize(v.xyz)));v.xyz+=D*len*position.y+S*len*position.x;gl_Position=projectionMatrix*v;}`;
export const TAIL_FS = HEAD + NOISE + /* glsl */`
uniform float amp,time;varying vec2 q;
void main(){float y=q.y;float w=.012+.10*max(y,0.);float x=q.x/w;
 float ix=q.x/(.006+.018*max(y,0.)),ion=exp(-ix*ix)*(.7+.6*vnoise(vec3(q.x*60.,y*9.-time*.6,2.)));
 float dust=exp(-x*x*(q.x>0.?1.2:3.));
 float f=y>0.?pow(max(1.-y,0.),2.2)*smoothstep(0.,.01,y+.004):0.;
 float coma=exp(-length(q)*85.)*2.2+.35*exp(-length(q)*24.);
 vec3 c=vec3(.42,.70,1.)*ion*f*.5+vec3(1.,.86,.66)*dust*f*.36+vec3(.62,1.,.82)*coma;gl_FragColor=vec4(c*amp,1.);}`;
