/* Display colors only. Stable IDs remain the storage identity; titles stay user-owned. */
(() => {
  'use strict';
  const colors = [
    ['01','Ice Blue','#DCE6EE','#EFF4F7','#3A4650'],
    ['02','Mist Blue','#BFCAD4','#E9ECF0','#343F49'],
    ['03','Blue Porcelain','#A7BBC8','#E9EEF1','#2D3A45'],
    ['04','Almond Milk','#E8E1D8','#F4F0EC','#4C453D'],
    ['05','Oat Beige','#D8CDC0','#F1EEE9','#463E36'],
    ['06','Cool Taupe','#B7ADA4','#EDEBE8','#39322C'],
    ['07','Blush Mist','#E4D5D5','#F7F2F2','#4F3F40'],
    ['08','Dusty Rose','#C9A8A8','#F3ECEC','#463335'],
    ['09','Mauve Taupe','#B29397','#F0E9EA','#3A2A2C'],
  ];
  window.DEFAULT_CATEGORY_TITLES = Object.freeze({'01':'小行動','02':'周計劃'});
  window.TABS_CONFIG = Object.freeze(colors.map(([id,name,accentColor,tintBg,textColor]) => Object.freeze({id,name,title:'',accentColor,tintBg,textColor})));
})();
