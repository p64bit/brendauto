// LUMEN feature registry (owner: integrator). Every agent owns js/features/<id>/ — this file already imports all of them,
// so you never need to edit it. Order matters: chapters/layers run in this order every frame.
import heroChapter from './hero/chapter.js';
import rewindChapter from './rewind/chapter.js';
import washChapter from './wash/chapter.js';
import polishChapter from './polish/chapter.js';
import protectChapter from './protect/chapter.js';
import finalChapter from './final/chapter.js';

import heroLayer from './hero/surface.js';
import baseLayer from './base/surface.js';
import rewindLayer from './rewind/surface.js';
import washLayer from './wash/surface.js';
import polishLayer from './polish/surface.js';
import protectLayer from './protect/surface.js';
import finalLayer from './final/surface.js';

import atmosSystem from './atmos/system.js';
import rewindSystem from './rewind/system.js';
import washSystem from './wash/system.js';
import polishSystem from './polish/system.js';
import protectSystem from './protect/system.js';
import finalSystem from './final/system.js';

export const CHAPTERS = [heroChapter, rewindChapter, washChapter, polishChapter, protectChapter, finalChapter];
export const LAYERS = [heroLayer, baseLayer, rewindLayer, washLayer, polishLayer, protectLayer, finalLayer];
export const SYSTEMS = [atmosSystem, rewindSystem, washSystem, polishSystem, protectSystem, finalSystem];
