'use strict';
(() => {
  // Migrate only known display preferences from the previous project name.
  try {
    for(const key of ['theme','layout','density','sidebar','player']) {
      const previous=localStorage.getItem('qmaxhub.'+key);
      if(localStorage.getItem('maxhub.'+key)===null&&previous!==null)localStorage.setItem('maxhub.'+key,previous);
    }
  } catch {}
  const system = matchMedia('(prefers-color-scheme: dark)');
  const themes = [
    {id:'system',name:'跟随系统',note:'随设备切换明暗',mode:'system',colors:['#fafafa','#171717','#080a0d']},
    {id:'light',name:'经典浅色',note:'简洁黑白',mode:'light',colors:['#fafafa','#ffffff','#171717']},
    {id:'dark',name:'经典深色',note:'沉静黑灰',mode:'dark',colors:['#04060a','#11151b','#f5f7fa']},
    {id:'peach',name:'蜜桃',note:'柔和暖粉',mode:'light',colors:['#fff7f4','#ffebe4','#a74732']},
    {id:'ivory',name:'暖纸',note:'温润米白',mode:'light',colors:['#f7f3ea','#eee5d5','#775c32']},
    {id:'sage',name:'鼠尾草',note:'清新草木',mode:'light',colors:['#f2f6f1','#e2ebdf','#486846']},
    {id:'lavender',name:'雾紫',note:'轻盈淡紫',mode:'light',colors:['#f7f5fc','#eae4f5','#7154a0']},
    {id:'ocean',name:'深海',note:'深蓝夜色',mode:'dark',colors:['#0c1722','#1b3043','#8cc8eb']},
    {id:'midnight',name:'午夜',note:'低光紫灰',mode:'dark',colors:['#17141f','#2d263d','#c4b2ea']},
  ];
  const normalize = choice => themes.some(theme=>theme.id===choice) ? choice : 'system';
  function apply(choice) {
    const theme = themes.find(theme=>theme.id===choice);
    const dark = theme.mode === 'dark' || (theme.mode === 'system' && system.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.dataset.palette = choice;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content',choice==='system'?(dark?'#080a0d':'#fafafa'):theme.colors[0]);
    document.querySelectorAll('[data-action="theme-choice"]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.value===choice)));
  }
  function preference() { try { return normalize(localStorage.getItem('maxhub.theme')); } catch { return 'system'; } }
  window.libraryThemes = themes;
  window.getLibraryTheme = preference;
  window.setLibraryTheme = choice => {
    choice = normalize(choice);
    try { localStorage.setItem('maxhub.theme', choice); } catch {}
    apply(choice);
  };
  system.addEventListener('change', () => apply(preference()));
  apply(preference());
})();
