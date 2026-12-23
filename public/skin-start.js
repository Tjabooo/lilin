// The skin's motion layer: phase.js for PHASE LOCK, public/skins/NAME.js for the others.
const skin = document.documentElement.dataset.skin;
import(skin === 'phase' ? '/phase.js' : `/skins/${skin}.js`).catch((e) => console.warn('skin', skin, e));
