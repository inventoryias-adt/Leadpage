/** Decide, antes da primeira pintura, se a abertura (Splash.tsx) toca: marca <html data-splash="off"> quando deve pular.
 *  Toca uma vez por dia (data local guardada em localStorage `fz_splash_day`) e uma vez por sessão (sessionStorage `fz_splash`). */
export const SPLASH_GATE = `(function(){try{var d=document.documentElement,p=location.pathname,f=/[?&]splash=1/.test(location.search);
if(f){return}
var t=new Date(),day=t.getFullYear()+'-'+t.getMonth()+'-'+t.getDate(),seen=false;try{seen=localStorage.getItem('fz_splash_day')===day}catch(e){}
if(seen||sessionStorage.getItem('fz_splash')||p==='/'||p.indexOf('/termos')===0||p==='/privacidade'||p.indexOf('/admin')===0||navigator.webdriver||matchMedia('(prefers-reduced-motion: reduce)').matches){d.setAttribute('data-splash','off')}
}catch(e){}})();`;
