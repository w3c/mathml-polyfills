// @ts-check
/* See the file ./LICENSE.txt for the LICENSE of this file. */
import {_MathTransforms} from './common/math-transforms.js'
import './mstyle/mstyle.js'
// After mstyle (attribute copy) and before measuring polyfills, so the
// selected maction child is visible when those polyfills measure.
import './maction/maction.js'
import './mglyph/mglyph.js'
import './mfenced/mfenced.js'
import './semantics/semantics.js'
import './bevelled/bevelled.js'
import './accent/accent.js'
import './horiz-align/horiz-align.js'
import './scriptshift/scriptshift.js'
import './mathsize/mathsize.js'
import './namedspace/namedspace.js'
import './menclose/menclose.js'
import './linethickness/linethickness.js'
import './ms/ms.js'
import './mathvariant/mathvariant.js'
import './mpadded/mpadded.js'
import './malign/malign.js'
import './mtable/mtable.js'
import './elem-math/elemMath.js'
import './linebreaking/linebreaking.js'
import './href/href.js'

const mathmlPolyfillsLoad = function() {
  // A page sets window.doNotRunTransformsOnPageLoad = true (before loading this) to call
  // transform() itself instead.
  if (!(/** @type {any} */ (window).doNotRunTransformsOnPageLoad)) {
    console.log("Running MathML polyfills.")
    // CSS that some polyfills need on the page (maction, elem-math).
    // Pages that call transform() themselves add this the same way.
    document.head.appendChild(_MathTransforms.getCSSStyleSheet());
    for (let m of document.querySelectorAll("math")) {
      // A math nested in another math (e.g., in an mtext) is handled by the
      // outer math's transform.
      if (m.parentElement && m.parentElement.closest('math')) {
        continue;
      }
      // transform() also runs the 'math' handlers (mstyle defaults, linebreaking) on m.
      _MathTransforms.transform(m);
    }
  }
}
if (document.readyState === "loading") {
  window.addEventListener('DOMContentLoaded', mathmlPolyfillsLoad)
} else {
  mathmlPolyfillsLoad()
}

export { _MathTransforms };
export default _MathTransforms;