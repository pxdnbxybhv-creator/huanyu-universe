// 各图层共享的 GLSL 片段。
export const NOISE = /* glsl */`
float hash11(float p){p=fract(p*.1031);p*=p+33.33;p*=p+p;return fract(p);}
float hash13(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
float vnoise(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
 return mix(mix(mix(hash13(i),hash13(i+vec3(1,0,0)),f.x),mix(hash13(i+vec3(0,1,0)),hash13(i+vec3(1,1,0)),f.x),f.y),
            mix(mix(hash13(i+vec3(0,0,1)),hash13(i+vec3(1,0,1)),f.x),mix(hash13(i+vec3(0,1,1)),hash13(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm(vec3 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vnoise(p);p=p*2.03+17.1;a*=.5;}return s;}
`;

// 通量守恒的点精灵：想要的直径小于 minPx 时不再缩小，而是按面积降低亮度，
// 这样远处的点不会闪烁，也不会整体变亮。
//   gl_PointSize = pointPx(desiredPx, minPx, vGain);
export const POINT = /* glsl */`
float pointPx(float px,float minPx,out float gain){float s=max(px,minPx);gain=(px*px)/(s*s);return s;}
`;

// 片元里：中心亮、边缘柔的星点轮廓，返回 0..1
export const SPRITE = /* glsl */`
float softDot(vec2 pc){vec2 q=pc*2.-1.;float r2=dot(q,q);if(r2>1.)discard;float k=1.-r2;return k*k;}
float starDot(vec2 pc){vec2 q=pc*2.-1.;float r2=dot(q,q);if(r2>1.)discard;return exp(-r2*7.)*(1.-r2);}
`;
