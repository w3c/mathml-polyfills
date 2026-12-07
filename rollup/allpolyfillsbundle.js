var allpolyfillsbundle = (function (exports) {
  'use strict';

  // @ts-check
  /* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
  /* vim: set ts=4 et sw=4 tw=80: */

  /* See the file ../LICENSE.txt for the LICENSE of this file. */

  const MATHML_NS = "http://www.w3.org/1998/Math/MathML";

  /**
   * The registry of polyfills. Each polyfill calls add() with a selector and a function that
   * transforms a matching element, and transform() runs them all on part of a page.
   */
  const _MathTransforms = {
    /** The polyfills in the order they were added, including repeated selectors (several add 'math'). */
    _pluginList: [],
    /** The CSS of all the polyfills. */
    _css: '',
    /** @type {HTMLStyleElement | undefined} A <style> holding _css, made when first needed. */
    _styleSheet: undefined,

    /**
     * A new <style> element with the CSS of all the polyfills, to add to a page or a shadow root
     * that has polyfilled MathML.
     * @returns {HTMLStyleElement}
     */
    getCSSStyleSheet: () => {
      if (!_MathTransforms._styleSheet || _MathTransforms._styleSheet.textContent !== _MathTransforms._css) {
        _MathTransforms._styleSheet = document.createElement('style');
        _MathTransforms._styleSheet.textContent = _MathTransforms._css;
      }
      return /** @type {HTMLStyleElement} */ (_MathTransforms._styleSheet.cloneNode(true));
    },

    /**
     * Runs every polyfill, in the order they were added, on the elements under root (and root
     * itself) that match its selector.
     * @param {Element | DocumentFragment} root
     */
    transform: root => {
      for (const plugin of _MathTransforms._pluginList) {
        const matches = Array.from(root.querySelectorAll(plugin.selector));
        // querySelectorAll() never returns root itself. Include it, so that
        // transform(mathElement) runs the handlers registered on 'math'
        // (mstyle defaults, linebreaking) on that math element too.
        if (root instanceof Element && root.matches(plugin.selector)) {
          matches.unshift(root);
        }

        // Since these are in tree-order, if we process them in reverse order (child first)
        // we should side-step the gnarliest of potential nesting issues
        matches.reverse().forEach(el => {
          const transformed = plugin.cb(el);
          // parentNode, not parentElement: an element directly in a shadow root has no parent element.
          if (transformed && transformed !== el && el.parentNode) {
            el.parentNode.replaceChild(transformed, el);
            if (el === root) {
              root = transformed;     // later plugins work on the replacement
            }
          }
        });
      }
    },

    /**
     * @param {string} selector the elements the polyfill transforms
     * @param {(el: Element) => Element | void} cb transforms an element; it returns the element's
     *     replacement, or the element itself (or nothing) to keep it
     * @param {string} [css] CSS that the transformed elements need
     */
    add: (selector, cb, css = '') => {
      _MathTransforms._pluginList.push({ selector, cb });
      _MathTransforms._css += css;
    }
  };


  /**
   * Same as cloneNode(true) except that shadow roots are copied
   * If you are using the transforms and you need to clone a node that potentially has a shadowRoot, use this so the shadowRoot is copied
   * As of November 2026, Elementary Math and Linebreaking transforms are the only transforms that have shadowRoots. 
   * @param {Element} el 
   * @param {Element} [clone] 
   * @returns {Element} -- the clone (only useful if function is called with one arg)
   */
  function cloneElementWithShadowRoot(el, clone) {
    if (clone === undefined) {
        clone = /** @type {Element} */ (el.cloneNode(true));
    }

    // rather than clone each element and then the children, we're assuming cloning the whole tree is most efficient
    // however, we still need to search 'el' to check for a shadowRoot.
    if (el.shadowRoot) {
        let shadowRoot = clone.attachShadow({ mode: "open" });
        shadowRoot.appendChild(_MathTransforms.getCSSStyleSheet());
        for (let i = 0; i < el.shadowRoot.childElementCount; i++) {
          shadowRoot.appendChild( cloneElementWithShadowRoot(el.shadowRoot.children[i]) );
        }
    }

    for (let i = 0; i < el.childElementCount; i++) {
        cloneElementWithShadowRoot(el.children[i], clone.children[i]);
    }

    return clone;
  }

  /**
   * @typedef {Object} MathDimensions
   * @property {number} width  width in CSS pixels
   * @property {number} height ascent above the baseline in CSS pixels
   * @property {number} depth  descent below the baseline in CSS pixels
   */

  /**
   * Force layout of {@code el} so subsequent {@code getBoundingClientRect}-style reads see fresh boxes.
   * Reading {@code offsetHeight} flushes pending layout for the relevant subtree.
   * @param {Element} el
   * @returns {void}
   */
  function forceLayout(el) {
    // @ts-ignore - reading offsetHeight for its side effect (forced reflow)
    void /** @type {HTMLElement} */ (el).offsetHeight;
  }

  /**
   * Measure the line-box dimensions of an in-DOM element by temporarily wrapping its children
   * with {@code <mrow><mspace/>…children…</mrow>}. The {@code mspace}'s top is the baseline,
   * so we can split the bounding box into ascent ({@code height}) and descent ({@code depth}).
   *
   * The element is replaced with a clone for the measurement and restored afterward; both swaps
   * are within a single tick so they should not visibly reflow.
   * @param {Element} el element already attached to the document
   * @returns {MathDimensions}
   */
  function getMathDimensions(el) {
    if (!el || !el.parentElement) {
      return { width: 0, height: 0, depth: 0 };
    }
    const mrow = document.createElementNS(MATHML_NS, 'mrow');
    mrow.appendChild(document.createElementNS(MATHML_NS, 'mspace'));
    const clone = cloneElementWithShadowRoot(el);
    while (clone.children.length > 0) {
      mrow.appendChild(clone.children[0]); // moves out of clone into mrow
    }
    clone.appendChild(mrow);
    const parent = el.parentElement;
    parent.replaceChild(clone, el);

    const mspace = /** @type {Element} */ (mrow.firstElementChild);
    const mspaceRect = mspace.getBoundingClientRect();
    const outerRect = mrow.getBoundingClientRect();

    parent.replaceChild(el, clone);

    return {
      width: outerRect.width,
      height: mspaceRect.y - outerRect.top,
      depth: outerRect.bottom - mspaceRect.y,
    };
  }

  /**
   * Measure {@code el} when it is not (yet) in the document by mounting it inside a hidden
   * {@code <math display="block">}, optionally with a leading {@code <mspace>} probe so the
   * baseline can be located. The element is detached and the probe removed before returning.
   * @param {Element} el element to measure (will be appended into the hidden math, then detached)
   * @param {{ withMspaceProbe?: boolean }} [options]
   *   {@code withMspaceProbe} (default {@code true}): include a leading {@code mspace} sibling so
   *   {@code height} / {@code depth} are split at the baseline. With {@code false}, {@code depth} is 0.
   * @returns {MathDimensions}
   */
  function measureInDetachedMath(el, options) {
    const math = document.createElementNS(MATHML_NS, 'math');
    math.setAttribute('display', 'block');
    Object.assign(/** @type {HTMLElement} */ (math).style, {
      position: 'absolute',
      left: '-9999px',
      top: '0',
      visibility: 'hidden',
      pointerEvents: 'none',
    });
    const mrow = document.createElementNS(MATHML_NS, 'mrow');
    /** @type {Element | null} */
    let mspace = null;
    {
      mspace = document.createElementNS(MATHML_NS, 'mspace');
      mrow.appendChild(mspace);
    }
    mrow.appendChild(el);
    math.appendChild(mrow);
    document.body.appendChild(math);
    forceLayout(math);

    const elRect = el.getBoundingClientRect();
    /** @type {MathDimensions} */
    let dims;
    if (mspace) {
      const baselineY = mspace.getBoundingClientRect().y;
      dims = {
        width: elRect.width,
        height: Math.max(0, baselineY - elRect.top),
        depth: Math.max(0, elRect.bottom - baselineY),
      };
    } else {
      dims = { width: elRect.width, height: elRect.height, depth: 0 };
    }

    el.remove();
    math.remove();
    return dims;
  }

  /**
   * Converts a CSS length unit to pixels and returns that as a number
   * @param{Element} element
   * @param {string} length 
   * @returns {number}
   */
  function convertToPx(element, length) {
    // quick check to see if we have common case of 'px'
    if (/px/.test(length)) {
        return parseFloat(length);
    }

    // add a temp element with desired length; set it as the width; record the width, then delete the temp element.
    // In Safari (Aug 2020), unknown elements in MathML are thrown out, so adding a 'div' results in 0 width. For some reason, 'img' is ok.
    let img = document.createElement("img");  // create temporary element
    let leafWrapper = document.createElementNS(MATHML_NS, 'mtext'); // mtext is integration point for HTML
    leafWrapper.appendChild(img);
    leafWrapper.style.overflow = "hidden";
    leafWrapper.style.visibility = "hidden";
    img.style.width = length;
    element.appendChild(leafWrapper);
    const result = leafWrapper.getBoundingClientRect().width;
    leafWrapper.remove();

    return result;
  }

  // @ts-check
  /* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
  /* vim: set ts=4 et sw=4 tw=80: */
  /* See the file ../LICENSE.txt for the LICENSE of this file. */


  /** @type {Record<string, readonly string[]>} */
  const TARGETS = {
    form: ['mo'],
    fence: ['mo'],
    separator: ['mo'],
    lspace: ['mo'],
    rspace: ['mo'],
    stretchy: ['mo'],
    symmetric: ['mo'],
    maxsize: ['mo'],
    minsize: ['mo'],
    largeop: ['mo'],
    movablelimits: ['mo'],
    accent: ['mo', 'mover', 'munderover'],
    linebreak: ['mo'],
    linebreakstyle: ['mo'],
    indentalign: ['mo'],
    indentshift: ['mo'],
    indentalignfirst: ['mo'],
    indentshiftfirst: ['mo'],
    indentalignlast: ['mo'],
    indentshiftlast: ['mo'],
    // height/depth/width on mstyle apply only to mspace, not mpadded, mglyph, or mtable.
    width: ['mspace'],
    height: ['mspace'],
    depth: ['mspace'],
    linethickness: ['mfrac'],
    bevelled: ['mfrac'],
    numalign: ['mfrac'],
    denomalign: ['mfrac'],
    subscriptshift: ['msub', 'msubsup'],
    superscriptshift: ['msup', 'msubsup'],
    align: ['munder', 'mover', 'munderover'],
    accentunder: ['munder', 'munderover'],
    rowalign: ['mtable'],
    columnalign: ['mtable'],
    groupalign: ['mtable'],
    alignmentscope: ['mtable'],
    columnwidth: ['mtable'],
    rowspacing: ['mtable'],
    columnspacing: ['mtable'],
    rowlines: ['mtable'],
    columnlines: ['mtable'],
    frame: ['mtable'],
    framespacing: ['mtable'],
    equalrows: ['mtable'],
    equalcolumns: ['mtable'],
    side: ['mtable'],
    minlabelspacing: ['mtable'],
    columnspan: ['mtd'],
    rowspan: ['mtd'],
    notation: ['menclose'],
    open: ['mfenced'],
    close: ['mfenced'],
    separators: ['mfenced'],
    mathvariant: ['mi', 'mn', 'mo', 'mtext', 'ms'],
    lquote: ['ms'],
    rquote: ['ms'],
  };

  /**
   * @param {Element} el
   * @returns {boolean}
   */
  function isMath(el) {
    return el.namespaceURI === MATHML_NS;
  }

  /**
   * True when this element sets a usable scriptsizemultiplier or scriptminsize.
   * An omitted attribute is not treated as the MathML 3 initial value: Core's
   * OpenType scale may not be 0.71, and it does not apply an 8pt floor.
   * @param {Element} el
   * @returns {boolean}
   */
  function hasActiveScriptSizing(el) {
    if (el.hasAttribute('scriptsizemultiplier')) {
      const mult = parseFloat(el.getAttribute('scriptsizemultiplier') || '');
      if (Number.isFinite(mult) && mult > 0) return true;
    }
    if (el.hasAttribute('scriptminsize')) {
      const minPx = convertToPx(el, el.getAttribute('scriptminsize') || '');
      if (Number.isFinite(minPx) && minPx > 0) return true;
    }
    return false;
  }

  /**
   * @param {Element} el
   * @returns {boolean}
   */
  function ancestorHasActiveScriptSizing(el) {
    let parent = el.parentElement;
    while (parent) {
      if (isMath(parent) && (parent.localName === 'mstyle' || parent.localName === 'math') && hasActiveScriptSizing(parent)) {
        return true;
      }
      parent = parent.parentElement;
    }
    return false;
  }

  /**
   * Accent scripts keep Core's font-size:inherit (they are not script-scaled).
   * @param {Element} el
   * @returns {boolean}
   */
  function isAccentScript(el) {
    const parent = el.parentElement;
    if (!parent || !isMath(parent)) return false;
    const childIndex = Array.prototype.indexOf.call(parent.children, el);
    const flag = (/** @type {string} */ name) => (parent.getAttribute(name) || '').toLowerCase() === 'true';
    const parentName = parent.localName;
    if (parentName === 'munder' && childIndex === 1 && flag('accentunder')) return true;
    if (parentName === 'mover' && childIndex === 1 && flag('accent')) return true;
    if (parentName === 'munderover' && childIndex === 1 && flag('accentunder')) return true;
    if (parentName === 'munderover' && childIndex === 2 && flag('accent')) return true;
    return false;
  }

  /**
   * Copy one inheritance root's attributes onto descendants that do not yet have them.
   * @param {Element} root
   * @returns {void}
   */
  function pushDown(root) {
    /** @type {{ name: string, value: string, targets: readonly string[] }[]} */
    const attrs = [];
    for (const attr of root.attributes) {
      if (attr.namespaceURI) continue;
      const targets = TARGETS[attr.localName];
      if (targets) attrs.push({ name: attr.localName, value: attr.value, targets });
    }
    const infix = root.getAttribute('infixlinebreakstyle');

    /**
     * @param {Element} el
     * @returns {void}
     */
    function walk(el) {
      for (const child of el.children) {
        if (!isMath(child) || child.localName === 'math') continue;
        for (const attr of attrs) {
          if (attr.targets.includes(child.localName) && !child.hasAttribute(attr.name)) {
            child.setAttribute(attr.name, attr.value);
          }
        }
        if (infix && child.localName === 'mo' && !child.hasAttribute('linebreakstyle')) {
          const form = (child.getAttribute('form') || '').toLowerCase();
          if (form !== 'prefix' && form !== 'postfix') {
            child.setAttribute('linebreakstyle', infix);
          }
        }
        walk(child);
      }
    }
    walk(root);
  }

  /**
   * @param {Element} el
   * @returns {number | null}
   */
  function readMathDepth(el) {
    const raw = getComputedStyle(el).getPropertyValue('math-depth').trim();
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }

  /**
   * @param {Element} el
   * @param {number} depth
   * @param {number} basePx
   * @param {number | null} multiplier null when scriptsizemultiplier is not set
   * @param {number | null} minPx null when scriptminsize is not set
   * @returns {void}
   */
  function setScriptFontSize(el, depth, basePx, multiplier, minPx) {
    if (depth <= 0 || el.hasAttribute('mathsize') || isAccentScript(el)) return;
    /** @type {number | null} */
    let px = null;
    if (multiplier != null) {
      px = basePx * multiplier ** depth;
      if (minPx != null) px = Math.max(minPx, px);
    } else if (minPx != null) {
      // Core already chose the size, possibly from OpenType. Only raise it.
      forceLayout(el);
      const current = parseFloat(getComputedStyle(el).fontSize);
      if (Number.isFinite(current) && current < minPx) px = minPx;
    }
    if (px == null) return;
    /** @type {HTMLElement} */ (el).style.fontSize = `${px.toFixed(3)}px`;
  }

  /**
   * @param {Element} root
   * @param {number} basePx
   * @param {number | null} multiplier
   * @param {number | null} minPx
   * @returns {boolean} false when `math-depth` cannot be read
   */
  function applyScriptSizingFromMathDepth(root, basePx, multiplier, minPx) {
    const baseDepth = readMathDepth(root);
    if (baseDepth == null) return false;
    const rootDepth = baseDepth;

    /**
     * @param {Element} el
     * @returns {void}
     */
    function walk(el) {
      for (const child of el.children) {
        if (!isMath(child) || child.localName === 'math') continue;
        const depth = readMathDepth(child);
        const d = depth == null ? 0 : depth - rootDepth;
        if (child.localName === 'mstyle' && hasActiveScriptSizing(child)) {
          setScriptFontSize(child, d, basePx, multiplier, minPx);
          applyScriptSizing(child);
          continue;
        }
        setScriptFontSize(child, d, basePx, multiplier, minPx);
        walk(child);
      }
    }
    walk(root);
    return true;
  }

  /**
   * Fallback when math-depth is not exposed. Counts the same increments as the
   * MathML Core user-agent stylesheet: mfrac children only in compact style,
   * mroot index +2, other scripts +1, accents excluded.
   * @param {Element} root
   * @param {number} basePx
   * @param {number | null} multiplier
   * @param {number | null} minPx
   * @returns {void}
   */
  function applyScriptSizingManual(root, basePx, multiplier, minPx) {
    /**
     * @param {Element} el
     * @returns {boolean}
     */
    function isCompact(el) {
      const attr = el.getAttribute('displaystyle');
      if (attr) return attr.toLowerCase() !== 'true';
      const mathStyle = getComputedStyle(el).getPropertyValue('math-style').trim();
      return mathStyle === 'compact';
    }

    /**
     * @param {Element} el
     * @param {number} depth
     * @param {boolean} compact
     * @returns {void}
     */
    function walk(el, depth, compact) {
      const kids = Array.from(el.children);
      for (let index = 0; index < kids.length; index++) {
        const child = kids[index];
        if (!isMath(child) || child.localName === 'math') continue;
        let d = depth + signedScriptlevel(child);
        let childCompact = compact;
        const name = el.localName;
        if (name === 'mfrac') {
          if (compact) d += 1;
          childCompact = true;
        } else if (name === 'mroot' && index > 0) {
          d += 2;
          childCompact = true;
        } else if ((name === 'msub' || name === 'msup' || name === 'msubsup' || name === 'mmultiscripts') && index > 0) {
          d += 1;
          childCompact = true;
        } else if ((name === 'munder' || name === 'mover' || name === 'munderover') && index > 0 && !isAccentScript(child)) {
          d += 1;
          childCompact = true;
        }
        if (child.localName === 'mstyle' && hasActiveScriptSizing(child)) {
          setScriptFontSize(child, d, basePx, multiplier, minPx);
          applyScriptSizing(child);
          continue;
        }
        setScriptFontSize(child, d, basePx, multiplier, minPx);
        walk(child, d, childCompact || isCompact(child));
      }
    }
    walk(root, 0, isCompact(root));
  }

  /**
   * Relative scriptlevel change ("+1" / "-2") on this element. Absolute values are
   * left to math-depth; the manual fallback cannot know the absolute level.
   * @param {Element} el
   * @returns {number}
   */
  function signedScriptlevel(el) {
    const raw = (el.getAttribute('scriptlevel') || '').trim();
    if (!/^[+-]\d+$/.test(raw)) return 0;
    return parseInt(raw, 10);
  }

  /**
   * @param {Element} root
   * @returns {void}
   */
  function applyScriptSizing(root) {
    if (!root.isConnected) return;
    /** @type {number | null} */
    let multiplier = null;
    if (root.hasAttribute('scriptsizemultiplier')) {
      const parsed = parseFloat(root.getAttribute('scriptsizemultiplier') || '');
      if (Number.isFinite(parsed) && parsed > 0) multiplier = parsed;
    }
    /** @type {number | null} */
    let minPx = null;
    if (root.hasAttribute('scriptminsize')) {
      const parsed = convertToPx(root, root.getAttribute('scriptminsize') || '');
      if (Number.isFinite(parsed) && parsed > 0) minPx = parsed;
    }
    if (multiplier == null && minPx == null) return;
    forceLayout(root);
    const basePx = parseFloat(getComputedStyle(root).fontSize);
    if (!Number.isFinite(basePx) || basePx <= 0) return;
    if (!applyScriptSizingFromMathDepth(root, basePx, multiplier, minPx)) {
      applyScriptSizingManual(root, basePx, multiplier, minPx);
    }
  }

  /**
   * Push inherited defaults from an mstyle or math element, then (for the outermost
   * such element) override script font sizes. Returns the same element so the
   * framework does not replace it.
   * @param {Element} el
   * @returns {Element}
   */
  function applyMathStyleRoot(el) {
    if (!isMath(el) || (el.localName !== 'mstyle' && el.localName !== 'math')) return el;
    pushDown(el);
    if (hasActiveScriptSizing(el) && !ancestorHasActiveScriptSizing(el)) {
      applyScriptSizing(el);
    }
    return el;
  }

  _MathTransforms.add('mstyle', applyMathStyleRoot);
  _MathTransforms.add('math', applyMathStyleRoot);

  // @ts-check
  /* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
  /* vim: set ts=4 et sw=4 tw=80: */
  /* See the file ../LICENSE.txt for the LICENSE of this file. */


  const BOUND = 'data-maction-bound';
  const ERROR_ATTR = 'data-maction-error';
  const ERROR_TEXT = 'invalid selection';
  const HIDDEN = 'none';

  /**
   * Display value for the shown child. `block math` is the MathML Core box.
   * Firefox does not accept it, and an ignored value leaves the user-agent
   * display:none in place.
   * @param {string} value
   * @returns {boolean}
   */
  function cssDisplayAccepted(value) {
    const probe = document.createElementNS(MATHML_NS, 'mrow');
    probe.style.display = value;
    return probe.style.display === value;
  }

  /** @type {string} */
  const SHOWN = cssDisplayAccepted('block math') ? 'block math' : 'inline';
  /** Hover delay before a tooltip popup opens. Focus opens it immediately. */
  const TOOLTIP_DELAY_MS = 400;

  const TOOLTIP_ID = 'maction-polyfill-tooltip';
  const STATUS_ID = 'maction-polyfill-statusline';

  /** @type {HTMLElement | null} */
  let tooltipEl = null;
  /** @type {Element | null} */
  let tooltipOwner = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let tooltipTimer = null;
  /** @type {Element | null} */
  let tooltipPending = null;

  /** @type {HTMLElement | null} */
  let statusEl = null;
  /** @type {Element | null} */
  let statusOwner = null;

  /**
   * @param {Element} el
   * @returns {boolean}
   */
  function isMathMLElement(el) {
    return el.namespaceURI === MATHML_NS;
  }

  /**
   * Element arguments of an maction. Ignores text, non-MathML elements, and the
   * error message this polyfill may have inserted.
   * @param {Element} el
   * @returns {Element[]}
   */
  function mathChildren$1(el) {
    return [...el.children].filter((child) =>
      isMathMLElement(child) && !child.hasAttribute(ERROR_ATTR)
    );
  }

  /**
   * Trimmed actiontype. Callers compare it case-sensitively: MathML 4
   * case-folds enumerated values only, and actiontype is an open string.
   * Missing becomes ''.
   * @param {Element} el
   * @returns {string}
   */
  function actionType(el) {
    const raw = el.getAttribute('actiontype');
    if (raw == null) return '';
    return raw.trim();
  }

  /**
   * Innermost maction of this action type at or above node.
   * Nested mactions of the same type: only that innermost one responds.
   * @param {EventTarget | null} node
   * @param {string} type
   * @returns {Element | null}
   */
  function nearestMactionOfType(node, type) {
    let el = node instanceof Element ? node : null;
    while (el) {
      if (isMathMLElement(el) && el.localName === 'maction' && actionType(el) === type) {
        return el;
      }
      el = el.parentElement;
    }
    return null;
  }

  /**
   * 1-based selected child, or null when the attribute is not a positive integer
   * in range. A missing attribute defaults to 1.
   * @param {Element} el
   * @param {number} count
   * @returns {number | null}
   */
  function selectedNumber(el, count) {
    if (!el.hasAttribute('selection')) {
      return count >= 1 ? 1 : null;
    }
    const raw = /** @type {string} */ (el.getAttribute('selection')).trim();
    if (!/^[1-9]\d*$/.test(raw)) return null;
    const n = Number(raw);
    if (n > count) return null;
    return n;
  }

  /**
   * @param {Element} el
   * @param {Element | null} shown
   */
  function showOnly(el, shown) {
    for (const child of el.children) {
      /** @type {MathMLElement} */ (child).style.display = child === shown ? SHOWN : HIDDEN;
    }
  }

  /**
   * @param {Element} el
   */
  function clearError(el) {
    const err = el.querySelector(':scope > [' + ERROR_ATTR + ']');
    if (err) err.remove();
  }

  /**
   * Visible merror, with the original children kept and hidden.
   * @param {Element} el
   */
  function showError(el) {
    let err = el.querySelector(':scope > [' + ERROR_ATTR + ']');
    if (!err) {
      err = document.createElementNS(MATHML_NS, 'merror');
      err.setAttribute(ERROR_ATTR, '');
      const msg = document.createElementNS(MATHML_NS, 'mtext');
      msg.textContent = ERROR_TEXT;
      err.appendChild(msg);
      el.appendChild(err);
    }
    showOnly(el, err);
  }

  /**
   * @param {Element} el
   * @returns {Element | null}
   */
  function shownChild(el) {
    const children = mathChildren$1(el);
    const type = actionType(el);
    // tooltip and statusline always present the first child. selection does not apply.
    if (type === 'tooltip' || type === 'statusline') {
      return children[0] || null;
    }
    const n = selectedNumber(el, children.length);
    if (n == null) return null;
    return children[n - 1] || null;
  }

  /**
   * @param {Element} el
   */
  function applyVisibility(el) {
    const shown = shownChild(el);
    if (!shown) {
      showError(el);
      return;
    }
    clearError(el);
    showOnly(el, shown);
  }

  /**
   * @param {Element} el
   */
  function cycleToggle(el) {
    const children = mathChildren$1(el);
    if (children.length === 0) return;
    const n = selectedNumber(el, children.length) || 1;
    const next = n >= children.length ? 1 : n + 1;
    el.setAttribute('selection', String(next));
    applyVisibility(el);
  }

  /**
   * @param {Element} el
   * @returns {string}
   */
  function messageText(el) {
    const msg = mathChildren$1(el)[1];
    if (!msg) return '';
    return (msg.textContent || '').replace(/\s+/g, ' ').trim();
  }

  /**
   * @returns {HTMLElement}
   */
  function ensureStatus() {
    if (statusEl) return statusEl;
    const region = document.createElement('div');
    region.id = STATUS_ID;
    region.className = 'maction-statusline';
    region.setAttribute('role', 'status');
    region.setAttribute('aria-live', 'polite');
    region.hidden = true;
    Object.assign(region.style, {
      position: 'fixed',
      left: '0',
      right: '0',
      bottom: '0',
      zIndex: '10000',
      background: '#f4f4f4',
      borderTop: '1px solid #bbb',
      padding: '0.25em 0.75em',
      font: '14px system-ui, sans-serif',
    });
    document.body.appendChild(region);
    statusEl = region;
    return region;
  }

  /**
   * @param {Element} el
   */
  function showStatus(el) {
    const region = ensureStatus();
    // Never assign window.status. The region is the whole status-line stand-in.
    region.textContent = messageText(el);
    region.hidden = false;
    statusOwner = el;
  }

  /**
   * @param {Element} el
   */
  function hideStatus(el) {
    if (statusOwner !== el || !statusEl) return;
    statusEl.textContent = '';
    statusEl.hidden = true;
    statusOwner = null;
  }

  /**
   * @returns {HTMLElement}
   */
  function ensureTooltip() {
    if (tooltipEl) return tooltipEl;
    const tip = document.createElement('div');
    tip.id = TOOLTIP_ID;
    tip.className = 'maction-tooltip';
    tip.setAttribute('role', 'tooltip');
    tip.hidden = true;
    Object.assign(tip.style, {
      position: 'fixed',
      zIndex: '10000',
      background: '#fffef5',
      border: '1px solid #888',
      padding: '0.3em 0.5em',
      boxShadow: '0 2px 6px rgba(0,0,0,0.15)',
      maxWidth: '40em',
    });
    document.body.appendChild(tip);
    tooltipEl = tip;
    return tip;
  }

  /**
   * @param {Element} el
   */
  function openTooltip(el) {
    const tip = ensureTooltip();
    const message = mathChildren$1(el)[1];
    tip.replaceChildren();
    const math = document.createElementNS(MATHML_NS, 'math');
    math.setAttribute('display', 'inline');
    if (message) {
      const clone = cloneElementWithShadowRoot(message);
      // The live message is display:none. Drop that so the popup can show it.
      /** @type {MathMLElement} */ (clone).style.display = '';
      math.appendChild(clone);
    }
    tip.appendChild(math);
    const rect = el.getBoundingClientRect();
    tip.style.left = rect.left + 'px';
    tip.style.top = (rect.bottom + 4) + 'px';
    tip.hidden = false;
    if (tooltipOwner && tooltipOwner !== el) {
      tooltipOwner.removeAttribute('aria-describedby');
    }
    tooltipOwner = el;
    el.setAttribute('aria-describedby', TOOLTIP_ID);
  }

  /**
   * @param {Element} el
   */
  function closeTooltip(el) {
    if (tooltipPending === el) {
      if (tooltipTimer != null) clearTimeout(tooltipTimer);
      tooltipTimer = null;
      tooltipPending = null;
    }
    if (tooltipOwner !== el) return;
    if (tooltipEl) tooltipEl.hidden = true;
    el.removeAttribute('aria-describedby');
    tooltipOwner = null;
  }

  /**
   * @param {Element} el
   */
  function scheduleTooltip(el) {
    if (tooltipOwner === el && tooltipEl && !tooltipEl.hidden) return;
    if (tooltipPending === el) return;
    if (tooltipTimer != null) clearTimeout(tooltipTimer);
    if (tooltipOwner && tooltipOwner !== el) closeTooltip(tooltipOwner);
    tooltipPending = el;
    tooltipTimer = setTimeout(() => {
      tooltipTimer = null;
      tooltipPending = null;
      openTooltip(el);
    }, TOOLTIP_DELAY_MS);
  }

  /**
   * @param {MathMLElement} el
   * @param {string} type
   */
  function bindOnce(el, type) {
    if (el.hasAttribute(BOUND)) return;
    el.setAttribute(BOUND, type);

    if (type === 'toggle') {
      el.addEventListener('click', (event) => {
        if (nearestMactionOfType(event.target, 'toggle') !== el) return;
        cycleToggle(el);
      });
      el.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        if (nearestMactionOfType(event.target, 'toggle') !== el) return;
        event.preventDefault();
        cycleToggle(el);
      });
      return;
    }

    if (type === 'tooltip') {
      el.addEventListener('pointerover', (event) => {
        if (nearestMactionOfType(event.target, 'tooltip') !== el) return;
        scheduleTooltip(el);
      });
      el.addEventListener('pointerout', (event) => {
        if (nearestMactionOfType(event.target, 'tooltip') !== el) return;
        const rel = event.relatedTarget;
        if (rel instanceof Node && el.contains(rel)) return;
        closeTooltip(el);
      });
      el.addEventListener('focus', () => openTooltip(el));
      el.addEventListener('blur', () => closeTooltip(el));
      return;
    }

    if (type === 'statusline') {
      el.addEventListener('pointerover', (event) => {
        if (nearestMactionOfType(event.target, 'statusline') !== el) return;
        showStatus(el);
      });
      el.addEventListener('pointerout', (event) => {
        if (nearestMactionOfType(event.target, 'statusline') !== el) return;
        const rel = event.relatedTarget;
        if (rel instanceof Node && el.contains(rel)) return;
        hideStatus(el);
      });
      el.addEventListener('focus', () => showStatus(el));
      el.addEventListener('blur', () => hideStatus(el));
    }
  }

  /**
   * @param {MathMLElement} el - Matched by the 'maction' selector.
   * @returns {Element}
   */
  const transformMaction = (el) => {
    if (!isMathMLElement(el) || el.localName !== 'maction') return el;

    const type = actionType(el);
    el.setAttribute('data-maction-polyfill', type);

    applyVisibility(el);

    const interactive = type === 'toggle' || type === 'tooltip' || type === 'statusline';
    const shown = shownChild(el);
    if (interactive && shown) {
      if (type === 'toggle') {
        el.style.cursor = 'pointer';
        el.tabIndex = 0;
        el.setAttribute('role', 'button');
      } else {
        // Focusable so the keyboard can open the tooltip or status text.
        if (!el.hasAttribute('tabindex')) el.tabIndex = 0;
      }
      bindOnce(el, type);
    }

    return el;
  };

  const MACTION_CSS = `
maction[data-maction-polyfill="toggle"] {
  cursor: pointer;
}
.maction-tooltip {
  position: fixed;
  z-index: 10000;
  background: #fffef5;
  border: 1px solid #888;
  padding: 0.3em 0.5em;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.15);
  max-width: 40em;
}
.maction-statusline {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 10000;
  background: #f4f4f4;
  border-top: 1px solid #bbb;
  padding: 0.25em 0.75em;
  font: 14px system-ui, sans-serif;
}
`;

  _MathTransforms.add('maction', transformMaction, MACTION_CSS);

  /***
   * Convert mglyph into img element.
   * This conversion should be valid everwhere mglyph is legal.
   ***/
  // @ts-check
  /* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
  /* vim: set ts=4 et sw=4 tw=80: */
  /* See the file ../LICENSE.txt for the LICENSE of this file. */



  /**
   * @param {HTMLElement} el 
   */
  const transformMglyph = (el) => {
      // if the attr value contains a pseudo-unit (width, height, depth),
      // these are converted to pixels
      const img = document.createElement("img");
      const attrs = el.attributes;
      for(let i = attrs.length - 1; i >= 0; i--) {
          switch(attrs[i].name) {
              case 'valign':
                  img.setAttribute('style', `vertical-align: ${attrs[i].value}`);
                  break;
              case 'width':
              case 'height':
                  img.setAttribute(attrs[i].name, convertToPx(el.parentElement, attrs[i].value).toString());
                  break;
              default:
                  img.setAttribute(attrs[i].name, attrs[i].value);
                  break;
          }
      }
      return img;
  };

  _MathTransforms.add('mglyph', transformMglyph);

  // @ts-check
  /***
   * Converts mfenced to the equivalent mrows (MathML 4, 3.3.8):
   * https://w3c.github.io/mathml/#presm_mfenced
   ***/
  /* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
  /* vim: set ts=4 et sw=4 tw=80: */
  /* See the file ../LICENSE.txt for the LICENSE of this file. */


  /** Attributes that only mfenced has. All others (the presentation attributes, including dir) are copied to the mrow. */
  const MFENCED_ONLY_ATTRIBUTES = ['open', 'close', 'separators'];

  /**
   * Trims and collapses whitespace as MathML does for the content of an mo.
   * Whitespace means space, tab, newline and carriage return only:
   * https://w3c.github.io/mathml/#fund_collapse
   * @param {string} text
   * @returns {string}
   */
  function collapseWhiteSpace$1(text) {
      return text.replace(/^[ \t\n\r]+|[ \t\n\r]+$/g, '').replace(/[ \t\n\r]+/g, ' ');
  }

  /**
   * @param {string} text
   * @param {'fence' | 'separator'} role
   * @returns {Element} `<mo fence="true">text</mo>` or `<mo separator="true">text</mo>`
   */
  function newOperator(text, role) {
      const operator = document.createElementNS(MATHML_NS, 'mo');
      operator.textContent = text;
      operator.setAttribute(role, 'true');
      return operator;
  }

  /**
   * The value of `open` or `close`. A missing attribute gets the default; one that
   * is present but empty (`open=""`) means no fence.
   * @param {Element} mfenced
   * @param {string} name
   * @param {string} defaultValue
   * @returns {string}
   */
  function getFence(mfenced, name, defaultValue) {
      const value = mfenced.getAttribute(name);
      return collapseWhiteSpace$1(value === null ? defaultValue : value);
  }

  /**
   * The separator characters, ignoring whitespace. `Array.from()` splits by code
   * point, so a character outside the BMP stays one separator.
   * @param {string | null} separators - The `separators` attribute (default ",").
   * @returns {string[]}
   */
  function getSeparators(separators) {
      return Array.from(separators === null ? ',' : separators).filter(c => !/[ \t\n\r]/.test(c));
  }

  /**
   * Returns an mrow equivalent to `mfenced`:
   *   <mrow> <mo fence="true">open</mo>
   *          <mrow> arg#1 <mo separator="true">sep#1</mo> ... arg#n </mrow>
   *          <mo fence="true">close</mo> </mrow>
   * The inner mrow is only used when there is more than one argument.
   * An empty fence (open="" or close="") is left out rather than written as an
   * empty mo: browsers give an empty mo operator spacing, which shows up as a gap.
   * The arguments are moved, not copied, so they keep their event listeners and
   * shadow roots (for example from maction and elementary math).
   * @param {Element} mfenced
   * @returns {Element}
   */
  const expandFencedElement = (mfenced) => {
      const mrow = document.createElementNS(MATHML_NS, 'mrow');
      for (const attribute of mfenced.attributes) {
          if (attribute.namespaceURI || !MFENCED_ONLY_ATTRIBUTES.includes(attribute.localName)) {
              mrow.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value);
          }
      }

      const open = getFence(mfenced, 'open', '(');
      if (open) {
          mrow.appendChild(newOperator(open, 'fence'));
      }

      const args = Array.from(mfenced.children);
      if (args.length === 1) {
          mrow.appendChild(args[0]);
      } else if (args.length > 1) {
          const separators = getSeparators(mfenced.getAttribute('separators'));
          const inner = document.createElementNS(MATHML_NS, 'mrow');
          args.forEach((arg, i) => {
              if (i > 0 && separators.length > 0) {
                  // Extra separators are ignored; if there are too few, the last one is repeated.
                  inner.appendChild(newOperator(separators[Math.min(i - 1, separators.length - 1)], 'separator'));
              }
              inner.appendChild(arg);
          });
          mrow.appendChild(inner);
      }

      const close = getFence(mfenced, 'close', ')');
      if (close) {
          mrow.appendChild(newOperator(close, 'fence'));
      }
      return mrow;
  };

  _MathTransforms.add('mfenced', expandFencedElement);

  // @ts-check
  /***
   * Makes the first child of <semantics> presentation MathML, since that is the only child MathML
   * Core displays (MathML 4, 6.5):
   * https://w3c.github.io/mathml/#mixing_elements_semantics
   *
   * If the first child isn't presentation MathML (for example, it is Content MathML), the content
   * of an <annotation-xml> with a presentation encoding is moved to the front. Failing that, the
   * first presentation child is moved to the front.
   ***/
  /* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
  /* vim: set ts=4 et sw=4 tw=80: */
  /* See the file ../LICENSE.txt for the LICENSE of this file. */


  /** Presentation MathML element names (MathML 4, including legacy ones the polyfills handle). */
  const PRESENTATION_ELEMENTS = new Set([
      'mi', 'mn', 'mo', 'mtext', 'mspace', 'ms', 'mglyph',
      'mrow', 'a', 'mfrac', 'msqrt', 'mroot', 'mstyle', 'merror', 'mpadded', 'mphantom',
      'mfenced', 'menclose', 'msub', 'msup', 'msubsup', 'munder', 'mover', 'munderover',
      'mmultiscripts', 'mtable', 'mlabeledtr', 'mtr', 'mtd', 'maligngroup', 'malignmark',
      'mstack', 'mlongdiv', 'msgroup', 'msrow', 'mscarries', 'mscarry', 'msline',
      'maction', 'semantics', 'none', 'mprescripts',
  ]);

  /**
   * @param {Element | null} el
   * @returns {boolean}
   */
  function isPresentationElement(el) {
      return el !== null && el.namespaceURI === MATHML_NS && PRESENTATION_ELEMENTS.has(el.localName);
  }

  /**
   * Whether an annotation-xml holds presentation MathML. The encoding is a media type, so it is
   * compared case-insensitively and without parameters.
   * @param {Element} el
   * @returns {boolean}
   */
  function isPresentationAnnotation(el) {
      if (el.namespaceURI !== MATHML_NS || el.localName !== 'annotation-xml' || el.childElementCount === 0) {
          return false;
      }
      const encoding = (el.getAttribute('encoding') || '').split(';')[0].trim().toLowerCase();
      return encoding === 'application/mathml-presentation+xml' || encoding === 'mathml-presentation';
  }

  /**
   * @param {Element} semantics
   * @returns {Element}
   */
  function transformSemantics(semantics) {
      if (isPresentationElement(semantics.firstElementChild)) {
          return semantics;
      }

      const annotation = Array.from(semantics.children).find(isPresentationAnnotation);
      if (annotation) {
          // Only the first child is displayed, so several elements are wrapped in one mrow.
          const presentation = annotation.childElementCount > 1 ?
              document.createElementNS(MATHML_NS, 'mrow') :
              document.createDocumentFragment();
          presentation.append(...annotation.childNodes);
          semantics.insertBefore(presentation, semantics.firstChild);
          annotation.remove();
          return semantics;
      }

      const presentation = Array.from(semantics.children).find(isPresentationElement);
      if (presentation) {
          semantics.insertBefore(presentation, semantics.firstChild);
      }
      return semantics;
  }

  _MathTransforms.add('math semantics', transformSemantics);

  /***
   * Handles the "bevelled" attribute on mfrac
   ***/
  /* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
  /* vim: set ts=4 et sw=4 tw=80: */


  /**
   * MathML / HTML boolean for `bevelled` (ASCII case-insensitive; empty = true when attribute present).
   * @param {Element} el
   * @returns {boolean}
   */
  function isBevelledTrue(el) {
      if (!el.hasAttribute('bevelled')) return false;
      const raw = el.getAttribute('bevelled');
      if (raw == null) return false;
      const v = raw.trim();
      if (v === '') return true;
      const t = v.toLowerCase();
      if (t === 'false' || t === '0' || t === 'no') return false;
      if (t === 'true' || t === 'yes' || t === '1') return true;
      return false;
  }

  /**
   * @param {HTMLElement} mfrac
   */
  const transformBevelled = (mfrac) => {
      if (!isBevelledTrue(mfrac)) return mfrac;
      if (mfrac.childElementCount !== 2) return mfrac;

      const numerator = mfrac.children[0];
      const denominator = mfrac.children[1];

      // Return an <mrow> element representing the bevelled fraction.
      // The numerator is shifted up 0.5em.
      const shiftAmount = convertToPx(numerator, '0.5em');

      const numeratorStyle = document.createElementNS(MATHML_NS, 'mstyle');
      numeratorStyle.setAttribute('displaystyle', 'false');
      numeratorStyle.setAttribute('scriptlevel', '+1');
      numeratorStyle.appendChild(numerator);

      const denominatorStyle = document.createElementNS(MATHML_NS, 'mstyle');
      denominatorStyle.setAttribute('displaystyle', 'false');
      denominatorStyle.setAttribute('scriptlevel', '+1');
      denominatorStyle.appendChild(denominator);

      // Measure each (in script style) so we can size the slash and the outer mpadded depth.
      const numDims = measureInDetachedMath(numeratorStyle);
      const denDims = measureInDetachedMath(denominatorStyle);
      const height = Math.max(numDims.height, denDims.height) + shiftAmount;

      const shiftedNumeratorHeight = numDims.height + shiftAmount;
      const slashMaxSize = Math.max(
          Math.max(shiftedNumeratorHeight, denDims.height),
          Math.max(numDims.depth + shiftAmount, denDims.depth)
      );

      const mrow = document.createElementNS(MATHML_NS, 'mrow');

      const mpadded = document.createElementNS(MATHML_NS, 'mpadded');
      mpadded.setAttribute('height', `${shiftedNumeratorHeight}px`);
      mpadded.setAttribute('depth', `${numDims.depth - shiftAmount}px`);
      mpadded.setAttribute('voffset', `${shiftAmount}px`);
      mpadded.appendChild(numeratorStyle);
      mrow.appendChild(mpadded);

      const slash = document.createElementNS(MATHML_NS, 'mo');
      slash.setAttribute('stretchy', 'true');
      slash.setAttribute('maxsize', `${Math.round(slashMaxSize)}px`);
      slash.setAttribute('symmetric', 'false');
      slash.setAttribute('lspace', '0px');
      slash.setAttribute('rspace', '0px');

      // looks like a bug in Chrome (https://github.com/w3c/mathml-core/issues/323) that makes the slash too wide -- setting the margins compensates but makes Firefox look bad (too tight)
      // const inset = Math.round(-0.02 * height);
      // slash.setAttribute('style', `margin-left: ${inset}px; margin-right: ${inset}px`);
      slash.appendChild(document.createTextNode('/'));
      mrow.appendChild(slash);

      mrow.appendChild(denominatorStyle);

      const mrowDims = measureInDetachedMath(mrow);

      const outerMpadded = document.createElementNS(MATHML_NS, 'mpadded');
      const downShift = shiftAmount / 2;
      outerMpadded.setAttribute('voffset', `${-downShift}px`);
      outerMpadded.setAttribute('height', `${Math.max(0, height - downShift)}px`);
      outerMpadded.setAttribute('depth', `${mrowDims.depth - shiftAmount}px`);
      outerMpadded.appendChild(mrow);
      return outerMpadded;
  };

  _MathTransforms.add('mfrac[bevelled]', transformBevelled);

  /***
   * Handles the "accent" attribute on an mo when it inside of
   *   munder, mover, and munderover
   * Handles the "accentunder" attribute on an mo when it inside of
   *   munderover
   ***/
  /* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
  /* vim: set ts=4 et sw=4 tw=80: */


  const EmbellishedOpsElements = ["msub", "msup", "msubsup", "munder", "mover", "munderover", "mmultiscripts", "mfrac", "semantics"];
  const MRowLikeElements =["mrow", "mstyle", "mphantom", "mpadded"];

  /**
   * 
   * @param {HTMLElement} el
   * @returns {boolean}
   */
  function isSpaceLike(el) {
    // FIX: doesn't check maction element whose selected sub-expression exists and is an embellished operator;
    if (el.tagName === 'mtext'|| el.tagName === 'mspace'|| el.tagName === 'maligngroup'|| el.tagName === 'malignmark') {
      return true;
     }
     if (MRowLikeElements.includes(el.tagName)) {
      for (let i=0; i < el.children.length; i++) {
        if (!isSpaceLike(el.children[i])) {
          return false;
        }
      }    if (el.tagName === 'maction' && el.hasAttribute("selection") && isSpaceLike(el.children[el.elAttribute("selection")])) {
        return true;
      }
      return true;
    }

    return false;
   
  }
   
  /**
   * 
   * @param {HTMLElement} el
   * @returns {[HTMLElement|null]}
   */
  function getEmbellishedOperator$1(el) {
   if (el.tagName === 'mo') {
     return el;
    }
    if (EmbellishedOpsElements.includes(el.tagName)) {
      return getEmbellishedOperator$1(el.firstChild);
    }

    if (MRowLikeElements.includes(el.tagName)) {
      for (let i=0; i < el.children.length; i++) {
        if (!isSpaceLike(el.children[i])) {
          return getEmbellishedOperator$1(el.children[i]);
        }
      }    return null;
    }

    return null;
  }

  /**
   * 
   * @param {HTMLElement} child 
   * @param {string} attrName 
   */
  function setAccentValue(child,attrName) {
    const op = getEmbellishedOperator$1(child);
    if (op === null) {
      return;
    }

    let accentVal = op.getAttribute("accent");
    if (accentVal === null && child.tagName === 'mo') {
      accentVal = "true";
    }  if (accentVal !== null) {
      child.parentElement.setAttribute(attrName, accentVal);
    }
  }

  /**
   * 
   * @param {HTMLElement} el 
   */
  const transformAccents = (el) => {
    // If the 2nd/3rd args are <mo> or if they have accent=true,
    // add 'accent'/'accentunder' = true to 'el' (mover, etc)
    if (!el.getAttribute("accentunder") && el.tagName !== 'mover') {
      // if accentunder is not set on munder/munderover, check to see if we should set it
      setAccentValue(el.children[1], 'accentunder');
    }
    if (!el.getAttribute("accent") && el.tagName !== 'munder') {
      // if accent is not set on mover/munderover, check to see if we should set it
      const child = el.children.length === 2 ? el.children[1] : el.children[2];
      setAccentValue(child, 'accent');
    }
  };

  _MathTransforms.add('munder', transformAccents);
  _MathTransforms.add('mover', transformAccents);
  _MathTransforms.add('munderover', transformAccents);

  /***
   * Handles the "numalign" and "denomalign" attributes on mfrac
   * Handles the "align" attribute on munder, mover, and munderover
   ***/
  /* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
  /* vim: set ts=4 et sw=4 tw=80: */
  /* See the file ../LICENSE.txt for the LICENSE of this file. */


  /**
   * @param {HTMLElement} child
   * @returns {number}
   */
  function getChildWidth(child) {
      return child.getBoundingClientRect().width;
  }

  /**
   * Handles left/right alignment by creating an mspace of the appropriate width
   *   on either the left or right side.
   * For something like a fraction numerator, 'child' is the numerator and 'maxWidth'
   *   is the denominator's width
   * @param {HTMLElement} child
   * @param {number} childWidth
   * @param {string} align
   * @param {number} maxWidth
   * @returns {HTMLElement}
   */
  function doAlignment(child, childWidth, align, maxWidth) {
      if (childWidth >= maxWidth || align === 'center') {
          return child;
      }

      // need to wrap child with mrow if it is not one already
      if (child.tagName !== 'mrow') {
          const sibling = child.nextElementSibling;
          const mrow = document.createElementNS(MATHML_NS, 'mrow');
          const parent = child.parentElement;
          mrow.appendChild(child);
          parent.insertBefore(mrow, sibling);
          child = mrow;
      }

      let mspace = document.createElementNS(MATHML_NS, 'mspace');
      mspace.setAttribute('width', `${(maxWidth - childWidth).toPrecision(2)}px`);
      if (align === 'left') {
          child.appendChild(mspace);
      } else if (align === 'right') {
          child.insertBefore(mspace, child.firstElementChild);
      }
      return child;

  }
  /**
   * @param {HTMLElement} el
   * @param {number} iChild
   * @param {number} iOther
   * @param {string} attr
   * @returns {HTMLElement}
   */
  function alignChild(el,iChild, iOther, attr) {
      doAlignment(el.children[iChild], getChildWidth(el.children[iChild]), el.getAttribute(attr),  getChildWidth(el.children[iOther]));
      return el;
  }

  /**
   * @param {HTMLElement} mfrac 
   */
  const transformNumerator = (mfrac) => {
      return alignChild(mfrac, 0, 1, 'numalign');
  };

  /**
   * @param {HTMLElement} mfrac 
   */
  const transformDenominator = (mfrac) => {
      return alignChild(mfrac, 1, 0, 'denomalign');
  };

  /**
   * @param {HTMLElement} el 
   */
  const transformMunderAndMover = (el) => {
      return alignChild(el, 1, 0, 'align');
  };

  /**
   * @param {HTMLElement} el 
   */
  const transformMunderover = (el) => {
      const align = el.getAttribute('align');
      const baseWidth = getChildWidth(el.children[0]);
      const underWidth = getChildWidth(el.children[1]);
      const overWidth = getChildWidth(el.children[2]);
      const maxWidth = Math.max(baseWidth, underWidth, overWidth);

      doAlignment(el.children[1], underWidth, align, maxWidth);
      doAlignment(el.children[2], overWidth, align, maxWidth);
      return el;
  };

  _MathTransforms.add('mfrac[numalign]', transformNumerator);
  _MathTransforms.add('mfrac[denomalign]', transformDenominator);

  _MathTransforms.add('munder[align]', transformMunderAndMover);
  _MathTransforms.add('mover[align]', transformMunderAndMover);
  _MathTransforms.add('munderover[align]', transformMunderover);

  /***
   * Polyfills subscriptshift / superscriptshift on msub, msup, msubsup (MathML Full).
   * Uses mpadded + voffset; lengths resolved via convertToPx on the script element.
   * Inner line-ascent / line-descent are measured so height and/or depth grow by the same amount as |voffset|.
   * Spec: minimum shift vs UA default; here the resolved length is applied as extra shift when the UA ignores these attributes.
   ***/
  /* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
  /* vim: set ts=4 et sw=4 tw=80: */
  /* See the file ../LICENSE.txt for the LICENSE of this file. */


  /**
   * @param {'down' | 'up'} dir subscript baseline down vs superscript baseline up
   * @param {HTMLElement} scriptEl
   * @param {number} shiftPx
   */
  function wrapScriptWithShift(scriptEl, shiftPx, dir) {
      if (!Number.isFinite(shiftPx) || shiftPx <= 0) return;
      const mpadded = document.createElementNS(MATHML_NS, 'mpadded');
      const parent = scriptEl.parentElement;
      if (!parent) return;
      parent.insertBefore(mpadded, scriptEl);
      mpadded.appendChild(scriptEl);

      const inner = getMathDimensions(mpadded);
      // Positive voffset moves ink toward line-over (up); subscript down => negative voffset and extra depth.
      const heightPx = Math.max(0, inner.height + (dir === 'up' ? shiftPx : 0));
      const depthPx = Math.max(0, inner.depth + (dir === 'down' ? shiftPx : 0));
      const v = dir === 'down' ? -shiftPx : shiftPx;

      mpadded.setAttribute('height', `${heightPx.toFixed(2)}px`);
      mpadded.setAttribute('depth', `${depthPx.toFixed(2)}px`);
      mpadded.setAttribute('voffset', `${v.toFixed(2)}px`);
  }

  /**
   * @param {HTMLElement} el
   * @param {number} index
   * @param {string} attrName
   * @param {'down' | 'up'} dir
   */
  function applyShiftAttr(el, index, attrName, dir) {
      if (!el.hasAttribute(attrName)) return;
      const raw = el.getAttribute(attrName);
      if (raw == null || !raw.trim()) {
          el.removeAttribute(attrName);
          return;
      }
      const scriptEl = el.children[index];
      if (!scriptEl) return;
      const px = convertToPx(scriptEl, raw.trim());
      el.removeAttribute(attrName);
      wrapScriptWithShift(scriptEl, px, dir);
  }

  /**
   * @param {HTMLElement} msub
   */
  const transformMsub = (msub) => {
      if (msub.childElementCount !== 2) return msub;
      applyShiftAttr(msub, 1, 'subscriptshift', 'down');
      return msub;
  };

  /**
   * @param {HTMLElement} msup
   */
  const transformMsup = (msup) => {
      if (msup.childElementCount !== 2) return msup;
      applyShiftAttr(msup, 1, 'superscriptshift', 'up');
      return msup;
  };

  /**
   * @param {HTMLElement} el
   */
  const transformMsubsup = (el) => {
      if (el.childElementCount !== 3) return el;
      if (!el.hasAttribute('subscriptshift') && !el.hasAttribute('superscriptshift')) {
          return el;
      }
      applyShiftAttr(el, 1, 'subscriptshift', 'down');
      applyShiftAttr(el, 2, 'superscriptshift', 'up');
      return el;
  };

  _MathTransforms.add('msub[subscriptshift]', transformMsub);
  _MathTransforms.add('msup[superscriptshift]', transformMsup);
  _MathTransforms.add('msubsup[subscriptshift]', transformMsubsup);
  _MathTransforms.add('msubsup[superscriptshift]', transformMsubsup);

  /***
   * Handles mathsize values "small", "normal", and "big"
  ***/
  /* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
  /* vim: set ts=4 et sw=4 tw=80: */
  /* See the file ../LICENSE.txt for the LICENSE of this file. */

  /**
   * @param {HTMLElement} el 
   */
  const transformSmall = (el) => {
      // this should only be called when mathsize="small"
      el.setAttribute("mathsize", "75%");
      return el;
  };

  /**
   * @param {HTMLElement} el 
   */
  const transformNormal = (el) => {
      // this should only be called when mathsize="normal"
      el.setAttribute("mathsize", "100%");
      return el;
  };

  /**
   * @param {HTMLElement} el 
   */
  const transformBig = (el) => {
      // this should only be called when mathsize="big"
      el.setAttribute("mathsize", "150%");
      return el;
  };

  _MathTransforms.add('[mathsize="small"]', transformSmall);
  _MathTransforms.add('[mathsize="normal"]', transformNormal);
  _MathTransforms.add('[mathsize="big"]', transformBig);

  /***
   * Changes namedspaces on lspace and rspace to recommended values.
   * For example, "thinmathspace" -> "0.16666666666666666em"
   ***/
  /* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
  /* vim: set ts=4 et sw=4 tw=80: */
  /* See the file ../LICENSE.txt for the LICENSE of this file. */

  /**
   * @param {HTMLElement} el 
   */

  // longer keynames first                           
  const MATHML_NAMED_SPACES = {
      veryverythinmathspace: "0.05555555555555555em",
      verythinmathspace: "0.1111111111111111em",
      thinmathspace: "0.16666666666666666em",
      veryverythickmathspace: "0.3888888888888889em",
      verythickmathspace:"0.3333333333333333em",
      thickmathspace: "0.2777777777777778em",
      mediummathspace: "0.2222222222222222em",
  };
                                 
  const transformNamedspace = (el) => {
      let attr = el.getAttribute("rspace");
      if(attr){
          for (const [k,v] of Object.entries(MATHML_NAMED_SPACES)) {
              attr = attr.replaceAll(k,v);
          }
          attr=attr.replaceAll("negative0","-0");
          el.setAttribute("rspace", attr);
      }
      attr = el.getAttribute("lspace");
      if(attr){
          for (const [k,v] of Object.entries(MATHML_NAMED_SPACES)) {
              attr = attr.replaceAll(k,v);
          }
          attr=attr.replaceAll("negative0","-0");
          el.setAttribute("lspace", attr);
      }
      return el;
  };


  // can't use comma to join selectors here it seems
  _MathTransforms.add('math *[rspace*="mathspace"]', transformNamedspace);
  _MathTransforms.add('math *[lspace*="mathspace"]', transformNamedspace);

  // @ts-check
  /***
   * Draws menclose (MathML 4, 3.3.9), which MathML Core doesn't include:
   * https://w3c.github.io/mathml/#presm_menclose
   *
   * When the browser draws every notation an element asks for (Firefox and Safari draw most of them),
   * the element is left alone. Otherwise it is replaced by an mrow whose padding makes room for the
   * notations and whose background is SVG images that draw them. The images' coordinates are
   * percentages of the mrow's size, so nothing has to be measured, and the drawing still fits if the
   * size changes later. 'radical' becomes an msqrt.
   *
   * A background image can't inherit the text color or font size, so the polyfill reads them when it
   * runs: a later change of color (on hover, for example) doesn't recolor the lines.
   ***/
  /* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
  /* vim: set ts=4 et sw=4 tw=80: */
  /* See the file ../LICENSE.txt for the LICENSE of this file. */


  /** Thickness of the lines in em. It and the paddings below are the values MathJax uses. */
  const LINE = 0.067;
  const HALF_LINE = LINE / 2;

  /** For horizontal and vertical lines: line them up with the pixels, as CSS borders are, instead of blurring them. */
  const CRISP = `shape-rendering='crispEdges'`;

  // The sides of the box, drawn just inside it. A nested <svg> at x or y = 100% moves the origin to
  // the right or bottom side, so that the line can be placed by its distance from that side.
  const TOP = `<line x1='0' y1='${HALF_LINE}em' x2='100%' y2='${HALF_LINE}em' ${CRISP}/>`;
  const BOTTOM = `<svg y='100%' overflow='visible'><line x1='0' y1='-${HALF_LINE}em' x2='100%' y2='-${HALF_LINE}em' ${CRISP}/></svg>`;
  const LEFT = `<line x1='${HALF_LINE}em' y1='0' x2='${HALF_LINE}em' y2='100%' ${CRISP}/>`;
  const RIGHT = `<svg x='100%' overflow='visible'><line x1='-${HALF_LINE}em' y1='0' x2='-${HALF_LINE}em' y2='100%' ${CRISP}/></svg>`;

  /**
   * The outline of a shape that fills the box, drawn just inside it: a line twice as thick, clipped
   * to the shape.
   * @param {string} id
   * @param {string} shape an SVG element without its closing '/>', such as "ellipse cx='50%' …"
   * @returns {string}
   */
  function inside(id, shape) {
      return `<clipPath id='${id}'><${shape}/></clipPath><${shape} stroke-width='${2 * LINE}em' clip-path='url(#${id})'/>`;
  }

  /**
   * A length in em, rounded so that sums such as 0.2 + 0.0335 don't print as 0.23350000000000001.
   * @param {number} amount
   * @returns {string}
   */
  function em(amount) {
      return `${+amount.toFixed(4)}em`;
  }

  /**
   * A line across the box between points given in percentages of its size (0, 50 or 100), with the
   * ends at 0% and 100% moved `inset` em in from the sides. A coordinate can't be 100% minus a
   * length, so the line is drawn `inset` further right and down (at 2 × inset instead of 0%) and a
   * nested <svg> moves it back.
   * @param {number} x1
   * @param {number} y1
   * @param {number} x2
   * @param {number} y2
   * @param {number} inset
   * @returns {string}
   */
  function insetLine(x1, y1, x2, y2, inset) {
      const dx = x1 === x2 ? 0 : inset;    // a vertical line stays where it is
      const dy = y1 === y2 ? 0 : inset;
      const at = (/** @type {number} */ percent, /** @type {number} */ shift) =>
          percent === 0 && shift ? em(2 * shift) : `${percent}%`;
      return `<svg x='${em(-dx)}' y='${em(-dy)}' overflow='visible'>` +
          `<line x1='${at(x1, dx)}' y1='${at(y1, dy)}' x2='${at(x2, dx)}' y2='${at(y2, dy)}'` +
          `${dx === 0 || dy === 0 ? ` ${CRISP}` : ''}/></svg>`;
  }

  /**
   * A strike across the box. Its ends are on the middle of the lines of a box drawn with it, so that
   * they don't stick out of the box's corners.
   * @param {number} x1
   * @param {number} y1
   * @param {number} x2
   * @param {number} y2
   * @returns {string}
   */
  function strike(x1, y1, x2, y2) {
      return insetLine(x1, y1, x2, y2, HALF_LINE);
  }

  /**
   * Room around the box for arrowheads, in em. The SVG can't draw outside the mrow, so when there
   * is an arrow, the mrow gets this much more padding and the other notations are drawn this far
   * inside it. Arrows go between the corners (or the middles of the sides) of that smaller box, and
   * their heads stick out past it, as in MathJax.
   */
  const ARROW_ROOM = 0.2;

  /** How far an arrow's ends are from the sides of the mrow: on the middle of the lines of a box. */
  const ARROW_END = ARROW_ROOM + HALF_LINE;

  /**
   * How far the line of an arrow stops short of the arrowhead's point, in em. There the arrowhead is
   * wider than the line, even with the line's square end.
   */
  const ARROW_GAP = 2 * LINE;

  /**
   * Half of an arrow: a line from one end (given in percentages of the box: 0, 50 or 100) to the
   * middle of the box, with an arrowhead at that end if 'head'. Placing it in a nested <svg> whose
   * origin is the side of the box nearest that end lets both points be single lengths.
   *
   * The arrowhead's point is exactly at the end. A gap at the start of the line's dash pattern stops
   * the line before the point, inside the arrowhead, and the line has square ends so that the two
   * halves of the arrow overlap in the middle instead of leaving a seam.
   * @param {number} x
   * @param {number} y
   * @param {boolean} head
   * @returns {string}
   */
  function halfArrow(x, y, head) {
      // [the origin, the end, the middle of the box] on one axis
      const axis = (/** @type {number} */ percent) =>
          percent === 50 ? ['0', '50%', '50%'] :
          percent === 0 ? ['0', em(ARROW_END), '50%'] : ['100%', em(-ARROW_END), '-50%'];
      const [x0, x1, x2] = axis(x);
      const [y0, y1, y2] = axis(y);
      return `<svg x='${x0}' y='${y0}' overflow='visible'><line x1='${x1}' y1='${y1}' x2='${x2}' y2='${y2}'` +
          (x === 50 || y === 50 ? ` ${CRISP}` : '') +
          (head ? ` marker-start='url(#head)' stroke-linecap='square' stroke-dasharray='999em ${em(ARROW_GAP)}' stroke-dashoffset='999em'` : '') +
          '/></svg>';
  }

  /**
   * An arrow across the box, between points given in percentages of its size (0, 50 or 100).
   * @param {number} x1
   * @param {number} y1
   * @param {number} x2
   * @param {number} y2
   * @param {number} arrowheads 1 (at the end) or 2 (at both ends)
   * @returns {string}
   */
  function arrow(x1, y1, x2, y2, arrowheads) {
      return halfArrow(x1, y1, arrowheads === 2) + halfArrow(x2, y2, true);
  }

  // An arrowhead 6 line thicknesses long and wide, with its point at the end of the line. It points
  // away from the start of the line (from the middle of the box to the end of the arrow).
  const ARROWHEAD = `<marker id='head' viewBox='0 0 10 10' refX='10' refY='5' markerWidth='6' markerHeight='6' ` +
      `orient='auto-start-reverse'><path d='M0,0 L10,5 L0,10 z' fill='currentColor' stroke='none'/></marker>`;

  // The curve of 'longdiv', 0.3em wide and as tall as the box. The viewBox stretches the path to
  // fit; 'non-scaling-stroke' keeps the line from being stretched with it.
  const LONGDIV_CURVE = `<svg width='0.3em' viewBox='0 0 10 10' preserveAspectRatio='none' overflow='visible'>` +
      `<path d='M0,0 C13,3 13,7 0,10' vector-effect='non-scaling-stroke'/></svg>`;

  /**
   * The notations the polyfill draws: the SVG that draws each one, and the padding it needs around
   * the content in em, as [top, right, bottom, left]. Without a padding, it is 0.2em on every side.
   * @type {Record<string, {svg: string, padding?: number[]}>}
   */
  const NOTATIONS = {
      longdiv: { svg: TOP + LONGDIV_CURVE, padding: [0.05 + LINE, 0.2, 0, 0.433] },
      actuarial: { svg: TOP + RIGHT, padding: [0.01, 0.1, 0, 0] },
      phasorangle: { svg: BOTTOM + `<line x1='0' y1='100%' x2='0.7em' y2='0'/>`, padding: [0.2, 0.2, LINE, 0.7] },
      box: { svg: TOP + RIGHT + BOTTOM + LEFT },
      roundedbox: { svg: inside('rounded', `rect width='100%' height='100%' rx='0.267em'`), padding: [0.267, 0.267, 0.267, 0.267] },
      circle: { svg: inside('circle', `ellipse cx='50%' cy='50%' rx='50%' ry='50%'`), padding: [0.267, 0.267, 0.267, 0.267] },
      left: { svg: LEFT },
      right: { svg: RIGHT },
      top: { svg: TOP },
      bottom: { svg: BOTTOM },
      madruwb: { svg: RIGHT + BOTTOM, padding: [0, 0.2, 0.2, 0] },
      updiagonalstrike: { svg: strike(0, 100, 100, 0) },
      downdiagonalstrike: { svg: strike(0, 0, 100, 100) },
      verticalstrike: { svg: strike(50, 0, 50, 100) },
      horizontalstrike: { svg: strike(0, 50, 100, 50) },
      uparrow: { svg: arrow(50, 100, 50, 0, 1) },
      downarrow: { svg: arrow(50, 0, 50, 100, 1) },
      rightarrow: { svg: arrow(0, 50, 100, 50, 1) },
      leftarrow: { svg: arrow(100, 50, 0, 50, 1) },
      northeastarrow: { svg: arrow(0, 100, 100, 0, 1) },
      southeastarrow: { svg: arrow(0, 0, 100, 100, 1) },
      northwestarrow: { svg: arrow(100, 100, 0, 0, 1) },
      southwestarrow: { svg: arrow(100, 0, 0, 100, 1) },
      updownarrow: { svg: arrow(50, 100, 50, 0, 2) },
      leftrightarrow: { svg: arrow(0, 50, 100, 50, 2) },
      northeastsouthwestarrow: { svg: arrow(0, 100, 100, 0, 2) },
      northwestsoutheastarrow: { svg: arrow(0, 0, 100, 100, 2) },
  };

  /** MathML 3 names for notations that MathML 4 renamed. */
  const OLD_NAMES = new Map([['updiagonalarrow', 'northeastarrow']]);

  /**
   * The notations in a notation attribute that the polyfill knows: lowercased (MathML 4 compares
   * them ASCII case-insensitively), renamed from MathML 3, and without repeats. Renderers may
   * ignore values they don't know.
   * @param {string} notation
   * @returns {string[]}
   */
  function knownNotations(notation) {
      const names = notation.toLowerCase().split(/[ \t\n\r]+/).map(name => OLD_NAMES.get(name) || name);
      return [...new Set(names)].filter(name => name === 'radical' || Object.hasOwn(NOTATIONS, name));
  }

  /**
   * The width and height of some MathML, laid out off screen.
   * @param {string} mathml the content of a math element
   * @returns {number[]}
   */
  function measure(mathml) {
      const wrapper = document.createElement('div');
      wrapper.style.cssText = 'position:fixed; left:0; top:0; visibility:hidden; width:max-content;';
      const math = document.createElementNS(MATHML_NS, 'math');
      math.innerHTML = mathml;
      wrapper.appendChild(math);
      document.body.appendChild(wrapper);
      const { width, height } = math.getBoundingClientRect();
      wrapper.remove();
      return [width, height];
  }

  /**
   * Whether two sizes are the same, allowing for rounding.
   * @param {number[]} a
   * @param {number[]} b
   * @returns {boolean}
   */
  function sameSize(a, b) {
      return Math.abs(a[0] - b[0]) < 0.5 && Math.abs(a[1] - b[1]) < 0.5;
  }

  /** @type {boolean | undefined} */
  let canStyleMathML;

  /**
   * Whether CSS padding on an mrow takes up space. The polyfill can't draw anything without it.
   * @returns {boolean}
   */
  function paddingWorks() {
      if (canStyleMathML === undefined) {
          canStyleMathML = !sameSize(measure('<mrow><mi>x</mi></mrow>'), measure('<mrow style="padding:8px"><mi>x</mi></mrow>'));
      }
      return canStyleMathML;
  }

  /** Whether the browser draws a notation itself, for each notation tested so far. @type {Map<string, boolean>} */
  const drawnNatively = new Map();

  /**
   * Whether the browser draws a notation itself. A browser without menclose lays it out as an mrow,
   * so a notation that adds no space around the content isn't drawn. Browsers that have menclose
   * may not have the MathML 4 arrows or phasorangle, so those are tested separately; the strikes
   * add no space even where they are drawn, so they are assumed to come with 'box'.
   * @param {string} notation
   * @returns {boolean}
   */
  function drawsNatively(notation) {
      if (notation === 'radical') {
          return false;   // the polyfill always uses msqrt (Firefox doesn't draw 'radical')
      }
      const test = notation.endsWith('arrow') ? 'rightarrow' : notation === 'phasorangle' ? 'phasorangle' : 'box';
      let drawn = drawnNatively.get(test);
      if (drawn === undefined) {
          drawn = !sameSize(measure('<mi>x</mi>'), measure(`<menclose notation="${test}"><mi>x</mi></menclose>`));
          drawnNatively.set(test, drawn);
      }
      return drawn;
  }

  /**
   * An mrow with el's attributes (except notation) and children. The children are moved, not
   * copied, so that event listeners other polyfills added to them (maction's, for example) still work.
   * @param {Element} el
   * @returns {Element}
   */
  function mrowFor(el) {
      const mrow = document.createElementNS(MATHML_NS, 'mrow');
      for (const attribute of el.attributes) {
          if (attribute.localName !== 'notation') {
              mrow.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value);
          }
      }
      mrow.append(...el.childNodes);
      return mrow;
  }

  /**
   * The CSS that pads the mrow and draws the notations as its background.
   * @param {string[]} notations notations other than 'radical'
   * @param {CSSStyleDeclaration} style the computed style of the menclose
   * @returns {string}
   */
  function drawingStyle(notations, style) {
      const padding = [0, 0, 0, 0];
      let shapes = '';
      let arrows = '';
      for (const notation of notations) {
          let { svg, padding: notationPadding = [0.2, 0.2, 0.2, 0.2] } = NOTATIONS[notation];
          // 'phasorangle' is the only notation that depends on the direction.
          if (notation === 'phasorangle' && style.direction === 'rtl') {
              svg = `<svg x='100%' overflow='visible'><g transform='scale(-1 1)'>${svg}</g></svg>`;
              notationPadding = [notationPadding[0], notationPadding[3], notationPadding[2], notationPadding[1]];
          }
          notationPadding.forEach((amount, side) => { padding[side] = Math.max(padding[side], amount); });
          if (notation.endsWith('arrow')) {
              arrows += svg;
          } else {
              shapes += svg;
          }
      }
      const room = arrows ? ARROW_ROOM : 0;
      /** @type {string[][]} [image, position, size] for each background layer */
      const layers = [];
      const image = (/** @type {string} */ drawing) => 'url("data:image/svg+xml,' + encodeURIComponent(
          `<svg xmlns='http://www.w3.org/2000/svg' color='${style.color}' font-size='${style.fontSize}' ` +
          `fill='none' stroke='currentColor' stroke-width='${LINE}em'>${drawing}</svg>`) + '")';
      if (shapes) {
          layers.push([image(shapes), `${em(room)} ${em(room)}`, `calc(100% - ${em(2 * room)}) calc(100% - ${em(2 * room)})`]);
      }
      if (arrows) {
          layers.push([image(`<defs>${ARROWHEAD}</defs>${arrows}`), '0 0', '100% 100%']);
      }
      // Longhands, so that a background color (from mathbackground, for example) is kept.
      return `padding: ${padding.map(amount => em(amount + room)).join(' ')}; ` +
          `background-image: ${layers.map(layer => layer[0]).join(', ')}; ` +
          `background-position: ${layers.map(layer => layer[1]).join(', ')}; ` +
          `background-size: ${layers.map(layer => layer[2]).join(', ')}; ` +
          'background-repeat: no-repeat;';
  }

  /**
   * @param {Element} el a menclose element
   * @returns {Element} the mrow that replaces it, or el itself when the browser draws it
   */
  function transformMEnclose(el) {
      const notations = knownNotations(el.getAttribute('notation') || '');

      // MathML 4: with no notation (or none it knows), menclose draws nothing. MathML 3 drew
      // 'longdiv', and a native implementation may still do that, so make it an mrow.
      if (notations.length === 0) {
          return mrowFor(el);
      }

      if (notations.every(drawsNatively) || !paddingWorks()) {
          // Give the browser the cleaned-up list, since it may compare names case-sensitively.
          if (el.getAttribute('notation') !== notations.join(' ')) {
              el.setAttribute('notation', notations.join(' '));
          }
          return el;
      }

      const style = getComputedStyle(el);
      const mrow = mrowFor(el);
      if (notations.includes('radical')) {
          const msqrt = document.createElementNS(MATHML_NS, 'msqrt');
          msqrt.append(...mrow.childNodes);
          mrow.appendChild(msqrt);
      }
      const drawn = notations.filter(notation => notation !== 'radical');
      if (drawn.length > 0) {
          const userStyle = mrow.getAttribute('style');
          mrow.setAttribute('style', (userStyle ? userStyle.trim().replace(/;?$/, '; ') : '') + drawingStyle(drawn, style));
      }
      return mrow;
  }

  _MathTransforms.add('menclose', transformMEnclose);

  /* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
  /* vim: set ts=4 et sw=4 tw=80: */
  /* See the file ../LICENSE.txt for the LICENSE of this file. */


  /**
   * @param {HTMLElement} el 
   */
  const transformThin = (el) => {
      // this should only be called when linethickness="thin"
      el.setAttribute("linethickness", "67%");
      return el;
  };

  /**
   * @param {HTMLElement} el 
   */
  const transformMedium = (el) => {
      // this should only be called when linethickness="medium"
      el.setAttribute("linethickness", "100%");
      return el;
  };

  /**
   * @param {HTMLElement} el 
   */
  const transformThick = (el) => {
      // this should only be called when linethickness="thick"
      el.setAttribute("linethickness", "167%");
      return el;
  };

  _MathTransforms.add('[linethickness="thin"]', transformThin);
  _MathTransforms.add('[linethickness="medium"]', transformMedium);
  _MathTransforms.add('[linethickness="thick"]', transformThick);

  /***
   * Handles lquote and rquote attrs on ms by replacing with mtext (MathML Core).
   ***/
  // @ts-check
  /* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
  /* vim: set ts=4 et sw=4 tw=80: */
  /* See the file ../LICENSE.txt for the LICENSE of this file. */


  /**
   * @param {string} text
   * @returns {string}
   */
  function collapseWhiteSpace(text) {
      // Collapse the whitespace as specified by the MathML specification.
      // https://w3c.github.io/mathml/chapter2.html#fund.collapse
      return text.replace(/^[\s]+|[\s]+$/g, '').replace(/[\s]+/g, ' ');
  }

  /**
   * @param {HTMLElement} ms
   * @returns {Element}
   */
  const transformMs = (ms) => {
      const lquote = ms.getAttribute('lquote') || '"';
      const rquote = ms.getAttribute('rquote') || '"';
      let content = collapseWhiteSpace(ms.textContent);
      if (lquote === rquote) {
          content = content.split(lquote).join('\\' + lquote);
      } else {
          content = content.split(lquote).join('\\' + lquote);
          content = content.split(rquote).join('\\' + rquote);
      }
      const mtext = document.createElementNS(MATHML_NS, 'mtext');
      for (const attr of Array.from(ms.attributes)) {
          if (attr.name !== 'lquote' && attr.name !== 'rquote') {
              mtext.setAttribute(attr.name, attr.value);
          }
      }
      mtext.textContent = lquote + content + rquote;
      return mtext;
  };

  _MathTransforms.add('ms', transformMs);

  // @ts-check
  /***
   * Maps characters to the Unicode math alphanumeric characters for a math style.
   * Used by mathvariant.js. It has no DOM code, so mathvarianttest.js can check it
   * under Node: node mathvariant/mathvarianttest.js
   ***/
  /* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
  /* vim: set ts=4 et sw=4 tw=80: */

  /* See the file ../LICENSE.txt for the LICENSE of this file. */

  /**
   * MathML mathvariant values to TeX unicode-math names in unimath-symbols.pdf,
   * plus possible TeX names for Arabic math alphabets, roundhand, and chancery.
   * @type {Map<string, string>}
   */
  const MATHVARIANT_STYLES = new Map([
      ['normal', 'mup'],
      ['bold', 'mbf'],
      ['italic', 'mit'],
      ['bold-italic', 'mbfit'],
      ['double-struck', 'Bbb'],
      ['bold-fraktur', 'mbffrak'],
      ['script', 'mscr'],
      ['bold-script', 'mbfscr'],
      ['fraktur', 'mfrak'],
      ['sans-serif', 'msans'],
      ['bold-sans-serif', 'mbfsans'],
      ['sans-serif-italic', 'mitsans'],
      ['sans-serif-bold-italic', 'mbfitsans'],
      ['monospace', 'mtt'],
      ['isolated', 'misol'],
      ['initial', 'minit'],
      ['tailed', 'mtail'],
      ['looped', 'mloop'],
      ['stretched', 'mstrc'],
      ['chancery', 'mchan'],
      ['roundhand', 'mrhnd'],
  ]);

  const abjad = [0, 1, -1, 21, 22, 2, 7, 23, 3, 24, 19, 6, 14, 20, 17, 25, 8,
      26, 15, 27, -1, -1, -1, -1, -1, -1, 16, 18, 10, 11, 12, 13, 4, 5, -1, 9];
  const dottedChars = 'ٮںڡٯ';
  /** @type {Record<string, string>} */
  const letterlikeDoubleStruck = {'C':'ℂ','H':'ℍ','N':'ℕ','P':'ℙ','Q':'ℚ','R':'ℝ','Z':'ℤ'};
  /** @type {Record<string, string>} */
  const letterlikeFraktur = {'C':'ℭ','H':'ℌ','I':'ℑ','R':'ℜ','Z':'ℨ'};
  /** @type {Record<string, string>} */
  const letterlikeScript = {'B':'ℬ','E':'ℰ','F':'ℱ','H':'ℋ','I':'ℐ','L':'ℒ','M':'ℳ','R':'ℛ','e':'ℯ','g':'ℊ','o':'ℴ'};
  //                          minit       mtail       mstrc       mloop        Bbb
  const missingCharMask = [0xF5080169, 0x5569157B, 0xA1080869, 0xF0000000, 0xF0000000];
  /** @type {Record<string, number>} */
  const offsetsGr = {'∂':51,'∇':25,'ϴ':17,'ϵ':52,'ϑ':53,'ϰ':54,'ϕ':55,'ϱ':56,'ϖ':57};
  const setsAr = ['misol', 'minit','mtail', 'mstrc', 'mloop', 'Bbb'];
  const setsDigit = ['mbf', 'Bbb', 'msans', 'mbfsans', 'mtt'];
  const setsEn = ['mbf', 'mit', 'mbfit', 'mscr', 'mbfscr', 'mfrak', 'Bbb', 'mbffrak', 'msans', 'mbfsans', 'mitsans', 'mbfitsans', 'mtt'];
  const setsGr = ['mbf', 'mit', 'mbfit', 'mbfsans', 'mbfitsans'];

  /**
   * Returns the Unicode math alphanumeric character corresponding to the
   * unstyled character ch and the mathStyle. If no such math alphanumeric
   * exists, returns ch. The Unicode math alphanumerics are divided into four
   * categories (ASCII digits, ASCII letters, Greek letters, and Arabic
   * letters) each of which contains math-style character sets with specific
   * character counts, e.g., 10 for the digit sets. This leads to a simple
   * encoding scheme (see the ASCII digits category) that's a bit complicated
   * by exceptions in the letter categories.
   * @param {string} ch - One character.
   * @param {string} mathStyle - A value from {@link MATHVARIANT_STYLES}.
   * @returns {string}
   */
  function getMathAlphanumeric(ch, mathStyle) {
      if (!mathStyle || mathStyle == 'mup')
          return ch                           // No change for upright

      let code = ch.charCodeAt(0);
      let n;                                   // Set index

      // ASCII digits
      if (ch >= '0' && ch <= '9') {
          code += 0x1D7CE - 0x30;              // Get math-digit codepoint
          n = setsDigit.indexOf(mathStyle);
          return n != -1 ? String.fromCodePoint(code + n * 10) : ch
      }

      // ASCII letters
      if (/[A-Za-z]/.test(ch)) {
          // Set up roundhand and chancery script styles
          let varsel = '';
          if (mathStyle == 'mchan' || mathStyle == 'mrhnd') {
              varsel = mathStyle == 'mchan' ? '︀' : '︁';
              mathStyle = 'mscr';
          }
          // Handle legacy Unicode Letterlike characters
          let chT = '';
          switch (mathStyle) {
              case 'mit':                     // Math italic
                  if (ch == 'h')
                      return 'ℎ'              // Letterlike italic h
                  break
              case 'mfrak':                   // Math fraktur
                  chT = letterlikeFraktur[ch];
                  break
              case 'mscr':                    // Math script
                  chT = letterlikeScript[ch];
                  break
              case 'Bbb':                     // Math blackboard bold (double-struck)
                  chT = letterlikeDoubleStruck[ch];
                  break
          }
          if (chT)
              return chT + varsel

          n = setsEn.indexOf(mathStyle);       // Get set index
          if (n == -1)                        // mathStyle isn't in setsEn
              return ch

          code -= 0x41;                        // Compute char offset in set
          if (code > 26)
              code -= 6;                       // No punct between lower & uppercase

          return String.fromCodePoint(code + 52 * n + 0x1D400) + varsel
      }

      // Greek letters
      if (ch >= 'Α' && ch <= 'ϵ' || ch == '∂' || ch == '∇') {
          if (mathStyle == 'mbf') {           // Math bold Greek special cases
              if (ch == 'Ϝ')
                  return '𝟊'                  // Digamma
              if (ch == 'ϝ')
                  return '𝟋'                  // digamma
          }
          n = setsGr.indexOf(mathStyle);
          if (n == -1)
              return ch
          let code0 = offsetsGr[ch];           // Offset if noncontiguous char
          if (code0) {
              code = code0;
          } else {
              code -= 0x391;                   // Map \Alpha to 0
              if (code > 25)
                  code -= 6;                   // Map 𝛼 down to end of UC Greek
          }
          return String.fromCodePoint(code + 58 * n + 0x1D6A8)
      }
      if (code < 0x627)                       // Unhandled codes preceding Arabic
          return ch == 'ı'                    // Dotless i and j
              ? '𝚤' : ch == 'ȷ'
              ? '𝚥' : ch

      if (code > 0x6BA)                       // No unhandled chars above U+06BA
          return ch

      // Arabic letters
      n = setsAr.indexOf(mathStyle);
      if (n == -1)
          return ch

      if (code <= 0x64A) {
          // Translate code from the dictionary order followed approximately
          // in the Unicode Arabic block to the abjad order used by Arabic math
          // alphabetics. Both orders start with alef, e.g., U+0627
          code = abjad[code - 0x0627];
          if (code == -1)
              return ch
      } else {
          code = dottedChars.indexOf(ch);     // Get dotted-char offset
          if (code == -1)
              return ch
          code += 28;
      }
      // Handle missing Arabic math characters
      if (mathStyle == 'misol') {
          if (code == 4)
              n = 1;                           // Use initial style's heh
      } else if ((1 << code) & missingCharMask[n - 1])
          return ch                           // Math-styled char not defined

      return String.fromCodePoint(32 * n + code + 0x1EE00)
  }

  // @ts-check
  /***
   * Converts the text of a token element that has a mathvariant attribute other
   * than 'normal' into the corresponding math-style characters, and removes the
   * attribute when every character was converted. The character mapping is in
   * math-alphanumerics.js; mathvarianttest.js checks it against an explicit table.
   ***/
  /* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
  /* vim: set ts=4 et sw=4 tw=80: */


  /** MathML whitespace (MathML 4, 2.1.7): space, tab, newline, carriage return. */
  const WHITESPACE = /^[ \t\n\r]$/;

  /**
   * Replaces the characters of `el`'s text by their math-style characters. Only text
   * directly in `el` is changed; child elements, such as the img that the mglyph
   * polyfill puts in a token, are left alone.
   * @param {Element} el - A token element with a mathvariant attribute.
   */
  const convertMathvariant = (el) => {
      // Enumerated attribute values are ASCII case-insensitive (MathML 4, 2.1.5.1).
      const mathvariant = (el.getAttribute('mathvariant') || '').trim().toLowerCase();
      const mathStyle = MATHVARIANT_STYLES.get(mathvariant);
      if (!mathStyle || mathStyle == 'mup')
          return

      let allConverted = true;
      for (const node of el.childNodes) {
          if (node.nodeType !== Node.TEXT_NODE)
              continue
          const text = /** @type {Text} */ (node);
          let converted = '';
          for (const ch of text.data) {
              const styled = getMathAlphanumeric(ch, mathStyle);
              // Whitespace is trimmed from tokens, so it doesn't need a math style.
              if (styled == ch && !WHITESPACE.test(ch))
                  allConverted = false;        // No math-style character in Unicode
              converted += styled;
          }
          text.data = converted;
      }
      if (allConverted)
          el.removeAttribute('mathvariant');
  };

  // mathvariant is only converted on token elements. On mstyle and math it is an
  // inherited default: the mstyle polyfill copies it onto the token elements inside.
  // (Converting an mstyle's text would replace all of its child elements.)
  const TOKEN_ELEMENTS_WITH_MATHVARIANT = 'mi[mathvariant], mn[mathvariant], mo[mathvariant], mtext[mathvariant], ms[mathvariant]';

  _MathTransforms.add(TOKEN_ELEMENTS_WITH_MATHVARIANT, convertMathvariant);

  /***
   * Handles width/height/depth attributes with % values for mpadded
   ***/
  // @ts-check
  /* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
  /* vim: set ts=4 et sw=4 tw=80: */
  /* See the file ../LICENSE.txt for the LICENSE of this file. */


  /**
   * @param {HTMLElement} el
   * @param {string} attr
   * @param {'width'|'height'|'depth'} dimension
   * @param {{ width: number, height: number, depth: number }} dimensions
   * @returns {boolean}
   */
  function replacePseudoAttr(el, attr, dimension, dimensions) {
      const raw = el.getAttribute(attr);
      if (raw == null) return false;
      const attrValue = raw.toLowerCase();
      if (attrValue.includes(dimension)) {
          const floatVal = parseFloat(attrValue) * dimensions[dimension] / (attrValue.includes('%') ? 100.0 : 1.0);
          el.setAttribute(attr, floatVal.toFixed(1) + 'px');
          return true;
      }
      return false;
  }

  /**
   * @param {HTMLElement} el
   * @param {string} attr
   * @param {{ width: number, height: number, depth: number }} dimensions
   * @returns {boolean} true if handled
   */
  function handleAttr(el, attr, dimensions) {
      if (!el.hasAttribute(attr)) {
          return false;
      }

      if (replacePseudoAttr(el, attr, 'width', dimensions)) {
          return true;
      }
      if (replacePseudoAttr(el, attr, 'height', dimensions)) {
          return true;
      }
      if (replacePseudoAttr(el, attr, 'depth', dimensions)) {
          return true;
      }

      return false;
  }

  /**
   * @param {HTMLElement} el 
   */
  const transformMpadded = (el) => {
      // if the attr value contains a pseudo-unit (width, height, depth),
      // these are converted to pixels
      const dimensions = getMathDimensions(el);       // do this before changing the attr values

      handleAttr(el, 'width', dimensions);
      handleAttr(el, 'height', dimensions);
      handleAttr(el, 'depth', dimensions);
      handleAttr(el, 'lspace', dimensions);
      handleAttr(el, 'voffset', dimensions);
      return el;
  };

  _MathTransforms.add('mpadded', transformMpadded);

  // @ts-check
  /* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
  /* vim: set ts=4 et sw=4 tw=80 */
  /*
    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in
    all copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
    THE SOFTWARE.
  */


  /** MathML container elements whose (any) children are part of the same alignment group flow. */
  const FULL_DESCEND = new Set([
    'mrow', 'mstyle', 'mpadded', 'mphantom', 'menclose', 'mfenced', 'msqrt', 'merror', 'mtd', 'math',
  ]);

  /** Elements whose FIRST argument carries the on-baseline content (scripts, roots, semantics). */
  const FIRST_ARG_ONLY = new Set([
    'msub', 'msup', 'msubsup', 'munder', 'mover', 'munderover', 'mmultiscripts', 'mroot', 'semantics',
  ]);

  const GROUPALIGN_VALUES = ['left', 'right', 'center', 'decimalpoint'];

  /**
   * MathML element children of {@code el} (skips text/comment and non-MathML nodes).
   * @param {Element} el
   * @returns {Element[]}
   */
  function mathChildren(el) {
    return Array.from(el.children).filter((c) => c.namespaceURI === MATHML_NS);
  }

  /**
   * Collect descendants named {@code localName} within a cell in document order, WITHOUT descending
   * into a nested {@code mtable} (a nested table is its own alignment scope).
   * @param {Element} root the cell content root (an {@code mtd})
   * @param {string} localName
   * @returns {Element[]}
   */
  function collectInScope(root, localName) {
    /** @type {Element[]} */
    const out = [];
    /** @param {Element} el */
    function walk(el) {
      for (const child of mathChildren(el)) {
        if (child.localName === localName) {
          out.push(child);
        }
        if (child.localName === 'mtable') {
          continue; // nested alignment scope: do not descend
        }
        walk(child);
      }
    }
    walk(root);
    return out;
  }

  /**
   * @param {string} token
   * @returns {string}
   */
  function normGroupalign(token) {
    const t = (token || '').trim().toLowerCase();
    return GROUPALIGN_VALUES.includes(t) ? t : '';
  }

  /**
   * Parse a {@code group-alignment-list} such as {@code "decimalpoint left left"}.
   * @param {string | null | undefined} raw
   * @returns {string[]}
   */
  function parseGroupalignList(raw) {
    if (raw == null) return [];
    return String(raw)
      .replace(/[{}]/g, ' ')
      .trim()
      .split(/\s+/)
      .map(normGroupalign)
      .filter(Boolean);
  }

  /**
   * Parse a {@code group-alignment-list-list} such as {@code "{left right} {decimalpoint left}"}.
   * When braces are omitted the whole value is treated as a single column list.
   * @param {string | null | undefined} raw
   * @returns {string[][]}
   */
  function parseGroupalignListList(raw) {
    if (raw == null || String(raw).trim() === '') return [];
    const s = String(raw).trim();
    if (s.indexOf('{') === -1) {
      const single = parseGroupalignList(s);
      return single.length ? [single] : [];
    }
    /** @type {string[][]} */
    const lists = [];
    const re = /\{([^}]*)\}/g;
    let m;
    while ((m = re.exec(s)) !== null) {
      const list = parseGroupalignList(m[1]);
      lists.push(list);
    }
    return lists;
  }

  /**
   * Pick entry {@code index} from a list, repeating the last entry for overflow.
   * @template T
   * @param {T[]} list
   * @param {number} index
   * @param {T} fallback
   * @returns {T}
   */
  function pick(list, index, fallback) {
    if (!list || list.length === 0) return fallback;
    return index < list.length ? list[index] : list[list.length - 1];
  }

  /**
   * Resolve the effective {@code groupalign} for the {@code ordinal}-th alignment group of a cell,
   * following the inheritance path maligngroup -> mtd -> mtr -> mtable -> default "left".
   * @param {Element} maligngroup the (original) maligngroup element
   * @param {number} ordinal index of this group within its cell (0-based)
   * @param {Element} mtd
   * @param {Element | null} mtr
   * @param {Element} mtable
   * @param {number} colIndex column index of the cell
   * @returns {string}
   */
  function resolveGroupalign(maligngroup, ordinal, mtd, mtr, mtable, colIndex) {
    const own = normGroupalign(maligngroup.getAttribute('groupalign') || '');
    if (own) return own;

    const mtdList = parseGroupalignList(mtd.getAttribute('groupalign'));
    if (mtdList.length) return pick(mtdList, ordinal, 'left');

    if (mtr) {
      const mtrListList = parseGroupalignListList(mtr.getAttribute('groupalign'));
      if (mtrListList.length) {
        const colList = pick(mtrListList, colIndex, mtrListList[mtrListList.length - 1]);
        if (colList && colList.length) return pick(colList, ordinal, 'left');
      }
    }

    const mtableListList = parseGroupalignListList(mtable.getAttribute('groupalign'));
    if (mtableListList.length) {
      const colList = pick(mtableListList, colIndex, mtableListList[mtableListList.length - 1]);
      if (colList && colList.length) return pick(colList, ordinal, 'left');
    }

    return 'left';
  }

  /**
   * The 'decimal point' character for a node, from the nearest {@code mstyle} or {@code math} ancestor that
   * sets one: MathML 4's {@code decimalcharacter}, or MathML 3's {@code decimalpoint}. Else ".".
   * @param {Element} node
   * @returns {string}
   */
  function getDecimalChar(node) {
    /** @type {Element | null} */
    let el = node;
    while (el) {
      if (el.namespaceURI === MATHML_NS && (el.localName === 'mstyle' || el.localName === 'math')) {
        const dp = el.getAttribute('decimalcharacter') || el.getAttribute('decimalpoint');
        if (dp) return dp;
        if (el.localName === 'math') break;
      }
      el = el.parentElement;
    }
    return '.';
  }

  /**
   * Collect, in document order, the {@code mn} elements of a cell that lie on the alignment
   * "baseline" per the decimalpoint scan rules (descend rows/style/padded/phantom/enclose/fenced/
   * sqrt fully; only the first argument of scripts/root/semantics; only the selected branch of
   * maction; skip everything else and nested tables).
   * @param {Element} mtd
   * @returns {Element[]}
   */
  function collectBaselineMn(mtd) {
    /** @type {Element[]} */
    const out = [];
    /** @param {Element} node */
    function scan(node) {
      const n = node.localName;
      if (n === 'mn') {
        out.push(node);
        return;
      }
      if (n === 'mtable') return;
      if (n === 'maction') {
        const sel = parseInt(node.getAttribute('selection') || '1', 10);
        const arg = mathChildren(node)[(isFinite(sel) ? sel : 1) - 1];
        if (arg) scan(arg);
        return;
      }
      if (FIRST_ARG_ONLY.has(n)) {
        const arg = mathChildren(node)[0];
        if (arg) scan(arg);
        return;
      }
      if (FULL_DESCEND.has(n)) {
        for (const child of mathChildren(node)) scan(child);
        return;
      }
      // Other elements (mfrac, mo, mi, mtext, mspace, ...): not on the alignment baseline; skip.
    }
    for (const child of mathChildren(mtd)) scan(child);
    return out;
  }

  /**
   * True if {@code a} precedes {@code b} in document order.
   * @param {Node} a
   * @param {Node} b
   * @returns {boolean}
   */
  function precedes(a, b) {
    return !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  }

  /**
   * Create a zero-width probe/spacer {@code <mspace>}.
   * @param {Document} doc
   * @returns {Element}
   */
  function newSpacer(doc) {
    const sp = doc.createElementNS(MATHML_NS, 'mspace');
    sp.setAttribute('width', '0px');
    return sp;
  }

  /**
   * The first non-whitespace-only sibling node in {@code dir} ("prev"|"next") from {@code node}.
   * @param {Node} node
   * @param {"prev" | "next"} dir
   * @returns {Node | null}
   */
  function adjacentMeaningful(node, dir) {
    let sib = dir === 'prev' ? node.previousSibling : node.nextSibling;
    while (sib) {
      if (sib.nodeType === 3) {
        if ((sib.nodeValue || '').trim() !== '') return sib; // text with content
      } else if (sib.nodeType === 1) {
        return sib;
      }
      sib = dir === 'prev' ? sib.previousSibling : sib.nextSibling;
    }
    return null;
  }

  /**
   * Right-edge x of the last character in a text node.
   * @param {Text} textNode
   * @returns {number}
   */
  function textRightX(textNode) {
    const range = textNode.ownerDocument.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, (textNode.nodeValue || '').length);
    return range.getBoundingClientRect().right;
  }

  /**
   * Left-edge x of the first character in a text node.
   * @param {Text} textNode
   * @returns {number}
   */
  function textLeftX(textNode) {
    const range = textNode.ownerDocument.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, 0);
    return range.getBoundingClientRect().left;
  }

  /**
   * @typedef {Object} GroupInfo
   * @property {Element} spacer   the mspace that replaced the maligngroup (group start marker)
   * @property {string}  align    resolved groupalign (left|right|center|decimalpoint)
   * @property {Element | null} markSpacer  the mspace that replaced the group's first malignmark, if any
   * @property {string}  markEdge left|right (edge of the mark)
   * @property {number}  leftWidth  measured width left of the alignment point (px)
   * @property {number}  rightWidth measured width right of the alignment point (px)
   */

  /**
   * @typedef {Object} CellInfo
   * @property {Element} mtd
   * @property {number}  col
   * @property {GroupInfo[]} groups
   */

  /**
   * Build the list of {@code mtr} rows and, for each, its {@code mtd} cells with a sequential column
   * index. Column/row spans are not modeled for alignment (spanning cells are excluded);
   * sequential indexing matches typical alignment tables.
   * @param {Element} mtable
   * @returns {{ mtr: Element, mtd: Element, col: number }[]}
   */
  function listCells(mtable) {
    /** @type {{ mtr: Element, mtd: Element, col: number }[]} */
    const cells = [];
    const rows = mathChildren(mtable).filter(
      (n) => n.localName === 'mtr' || n.localName === 'mlabeledtr'
    );
    for (const mtr of rows) {
      let col = 0;
      for (const mtd of mathChildren(mtr)) {
        if (mtd.localName !== 'mtd') continue; // e.g. mlabeledtr label mtd still counts as a cell
        cells.push({ mtr, mtd, col });
        col += 1;
      }
    }
    return cells;
  }

  /**
   * Phase 1: for every cell that contains in-scope alignment groups, resolve each group's align type,
   * assign marks to groups (first mark wins), and replace the maligngroup/malignmark elements with
   * mspace probes. Returns per-cell info (only cells that actually have groups).
   * @param {Element} mtable
   * @returns {CellInfo[]}
   */
  function collectAndProbe(mtable) {
    const doc = mtable.ownerDocument;
    /** @type {CellInfo[]} */
    const cellInfos = [];

    for (const { mtr, mtd, col } of listCells(mtable)) {
      const groupEls = collectInScope(mtd, 'maligngroup');
      if (groupEls.length === 0) continue;
      const markEls = collectInScope(mtd, 'malignmark');

      // Assign each mark to the group it belongs to (last preceding maligngroup); first mark wins.
      /** @type {{ el: Element, edge: string }[]} */
      const markForGroup = new Array(groupEls.length).fill(null);
      for (const mark of markEls) {
        let gi = -1;
        for (let i = 0; i < groupEls.length; i++) {
          if (precedes(groupEls[i], mark)) gi = i;
          else break;
        }
        if (gi >= 0 && markForGroup[gi] == null) {
          const edge = (mark.getAttribute('edge') || 'left').trim().toLowerCase();
          markForGroup[gi] = { el: mark, edge: edge === 'right' ? 'right' : 'left' };
        }
      }

      /** @type {GroupInfo[]} */
      const groups = [];
      for (let i = 0; i < groupEls.length; i++) {
        const align = resolveGroupalign(groupEls[i], i, mtd, mtr, mtable, col);
        const mark = markForGroup[i];
        const spacer = newSpacer(doc);
        const markSpacer = mark ? newSpacer(doc) : null;
        groups.push({
          spacer,
          align,
          markSpacer,
          markEdge: mark ? mark.edge : 'left',
          leftWidth: 0,
          rightWidth: 0,
        });
      }

      // Replace marks first (they may be nested inside group content), then the group markers.
      for (let i = 0; i < groupEls.length; i++) {
        const mark = markForGroup[i];
        const markSpacer = groups[i].markSpacer;
        if (mark && markSpacer && mark.el.parentNode) {
          mark.el.parentNode.replaceChild(markSpacer, mark.el);
        }
      }
      for (let i = 0; i < groupEls.length; i++) {
        const parent = groupEls[i].parentNode;
        if (parent) parent.replaceChild(groups[i].spacer, groupEls[i]);
      }

      cellInfos.push({ mtd, col, groups });
    }

    return cellInfos;
  }

  /**
   * Phase 2: measure each group's leftWidth/rightWidth (relative to the group start) in the current
   * layout. Requires the probes to be in the live, laid-out document.
   * @param {CellInfo[]} cellInfos
   * @returns {void}
   */
  function measureGroups(cellInfos) {
    for (const cell of cellInfos) {
      const { mtd, groups } = cell;

      // Right edge of the whole cell content (end of the last group).
      const contentRange = mtd.ownerDocument.createRange();
      contentRange.selectNodeContents(mtd);
      const contentRight = contentRange.getBoundingClientRect().right;

      // mn elements available for decimalpoint alignment in this cell.
      const baselineMn = collectBaselineMn(mtd);

      for (let i = 0; i < groups.length; i++) {
        const g = groups[i];
        const startX = g.spacer.getBoundingClientRect().left;
        const endX =
          i + 1 < groups.length
            ? groups[i + 1].spacer.getBoundingClientRect().left
            : contentRight;
        const fullWidth = Math.max(0, endX - startX);

        let pointX;
        if (g.markSpacer) {
          pointX = markPointX(g.markSpacer, g.markEdge);
        } else if (g.align === 'left') {
          pointX = startX;
        } else if (g.align === 'right') {
          pointX = endX;
        } else if (g.align === 'center') {
          pointX = (startX + endX) / 2;
        } else {
          // decimalpoint
          pointX = decimalPointX(g.spacer, i + 1 < groups.length ? groups[i + 1].spacer : null, baselineMn, endX);
        }

        let leftWidth = pointX - startX;
        if (leftWidth < 0) leftWidth = 0;
        if (leftWidth > fullWidth) leftWidth = fullWidth;
        g.leftWidth = leftWidth;
        g.rightWidth = fullWidth - leftWidth;
      }
    }
  }

  /**
   * x-position of a mark's alignment point.
   * @param {Element} markSpacer
   * @param {string} edge left|right
   * @param {number} startX group start (fallback)
   * @param {number} endX group end (fallback)
   * @returns {number}
   */
  function markPointX(markSpacer, edge, startX, endX) {
    if (edge === 'right') {
      const prev = adjacentMeaningful(markSpacer, 'prev');
      if (prev) {
        if (prev.nodeType === 3) return textRightX(/** @type {Text} */ (prev));
        return /** @type {Element} */ (prev).getBoundingClientRect().right;
      }
      return markSpacer.getBoundingClientRect().left;
    }
    const next = adjacentMeaningful(markSpacer, 'next');
    if (next) {
      if (next.nodeType === 3) return textLeftX(/** @type {Text} */ (next));
      return /** @type {Element} */ (next).getBoundingClientRect().left;
    }
    return markSpacer.getBoundingClientRect().left;
  }

  /**
   * x-position of the decimal-point alignment point: right edge of the character before the first
   * decimal point in the first baseline {@code mn} of the group. Falls back to the group's right edge.
   * @param {Element} startSpacer this group's start marker
   * @param {Element | null} nextSpacer next group's start marker (null for the last group)
   * @param {Element[]} baselineMn baseline mn elements of the cell
   * @param {number} endX group end (fallback)
   * @returns {number}
   */
  function decimalPointX(startSpacer, nextSpacer, baselineMn, endX) {
    /** @type {Element | null} */
    let mn = null;
    for (const cand of baselineMn) {
      if (!precedes(startSpacer, cand)) continue;
      if (nextSpacer && !precedes(cand, nextSpacer)) continue;
      mn = cand;
      break;
    }
    if (!mn) return endX; // no number: behave like groupalign="right"

    const textNode = /** @type {Text | undefined} */ (
      Array.from(mn.childNodes).find((n) => n.nodeType === 3 && (n.nodeValue || '').trim() !== '')
    );
    if (!textNode) return mn.getBoundingClientRect().right;

    const decChar = getDecimalChar(mn);
    const data = textNode.nodeValue || '';
    const idx = data.indexOf(decChar);
    const range = textNode.ownerDocument.createRange();
    if (idx < 0) {
      // No decimal point: right edge of the last character.
      return mn.getBoundingClientRect().right;
    }
    // Right edge of the character before the decimal point (idx === 0 -> left edge of content).
    range.setStart(textNode, 0);
    range.setEnd(textNode, idx);
    const r = range.getBoundingClientRect();
    return idx === 0 ? r.left : r.right;
  }

  /**
   * Phase 3: compute per-column, per-group-index maxima of leftWidth/rightWidth.
   * @param {CellInfo[]} cellInfos
   * @returns {Map<number, { leftMax: number[], rightMax: number[] }>}
   */
  function computeColumnMaxima(cellInfos) {
    /** @type {Map<number, { leftMax: number[], rightMax: number[] }>} */
    const byCol = new Map();
    for (const cell of cellInfos) {
      let entry = byCol.get(cell.col);
      if (!entry) {
        entry = { leftMax: [], rightMax: [] };
        byCol.set(cell.col, entry);
      }
      for (let i = 0; i < cell.groups.length; i++) {
        const g = cell.groups[i];
        if (i >= entry.leftMax.length) {
          entry.leftMax.push(g.leftWidth);
          entry.rightMax.push(g.rightWidth);
        } else {
          entry.leftMax[i] = Math.max(entry.leftMax[i], g.leftWidth);
          entry.rightMax[i] = Math.max(entry.rightMax[i], g.rightWidth);
        }
      }
    }
    return byCol;
  }

  /**
   * Phase 4 (port of {@code SetAlignGroupWidth}): widen each group's leading spacer so its alignment
   * point lands at the column-wide position, then append a trailing spacer so every cell in the
   * column ends up the same width (keeps groups aligned under any {@code columnalign}).
   * @param {CellInfo[]} cellInfos
   * @param {Map<number, { leftMax: number[], rightMax: number[] }>} byCol
   * @returns {void}
   */
  function applySpacerWidths(cellInfos, byCol) {
    for (const cell of cellInfos) {
      const entry = byCol.get(cell.col);
      if (!entry) continue;
      let prevRightExcess = 0;
      for (let i = 0; i < cell.groups.length; i++) {
        const g = cell.groups[i];
        const leftMax = entry.leftMax[i] || 0;
        const rightMax = entry.rightMax[i] || 0;
        const width = Math.max(0, prevRightExcess + (leftMax - g.leftWidth));
        setSpacerWidth(g.spacer, width);
        prevRightExcess = Math.max(0, rightMax - g.rightWidth);
      }
      if (prevRightExcess > 0.01) {
        const trailing = newSpacer(cell.mtd.ownerDocument);
        setSpacerWidth(trailing, prevRightExcess);
        cell.mtd.appendChild(trailing);
      }
    }
  }

  /**
   * @param {Element} spacer
   * @param {number} px
   * @returns {void}
   */
  function setSpacerWidth(spacer, px) {
    spacer.setAttribute('width', `${px.toFixed(3)}px`);
  }

  /**
   * Process one {@code mtable}'s alignment groups in place.
   * @param {Element} mtable
   * @returns {void}
   */
  function processAlignmentGroups(mtable) {
    const cellInfos = collectAndProbe(mtable);
    if (cellInfos.length === 0) return;
    forceLayout(mtable);
    measureGroups(cellInfos);
    const byCol = computeColumnMaxima(cellInfos);
    applySpacerWidths(cellInfos, byCol);
  }

  /**
   * Transform entry point, registered on {@code maligngroup}. Processes the group's enclosing
   * {@code mtable} (alignment scope) once, in place; later groups in the same scope are already
   * detached (replaced by spacers) and are skipped. Returns {@code null} so the framework does not
   * replace anything; the {@code mtable} polyfill then handles column layout.
   * @param {Element} maligngroup
   * @returns {null}
   */
  function transformMalign(maligngroup) {
    if (!maligngroup.isConnected) return null; // already handled as part of its scope
    const mtable = maligngroup.closest('mtable');
    if (!mtable) return null; // not inside a table: no alignment scope
    try {
      processAlignmentGroups(mtable);
    } catch (e) {
      // Alignment is a best-effort enhancement; never break the surrounding table.
      console.warn('malign polyfill: skipped an mtable due to', e);
    }
    return null;
  }

  _MathTransforms.add('maligngroup', transformMalign);

  /* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
  /* vim: set ts=4 et sw=4 tw=80 */
  /* See the file ../LICENSE.txt for the LICENSE of this file. */


  /** @type {boolean | null} */
  let nativeMtablePresentationAttrsCache = null;

  /** @type {boolean | null} */
  let nativeMlabeledtrSideLayoutCache = null;

  /** @type {readonly string[]} */
  const ROWALIGN_VALUES = ['top', 'bottom', 'center', 'baseline', 'axis'];

  /** @type {readonly string[]} */
  const COLUMNALIGN_VALUES = ['left', 'center', 'right'];

  /** @type {readonly string[]} */
  const LINESTYLE_VALUES = ['none', 'solid', 'dashed'];

  /**
   * Fallback axis-height length when the U+2212 measurement probe fails (pixels via {@link convertToPx}).
   */
  const AXIS_ROWALIGN_FALLBACK_EX = '0.25ex';

  /**
   * Whether the UA supports column {@code subgrid} for cross-row {@code mtable} column sizing.
   * @returns {boolean}
   */
  function supportsColumnSubgrid() {
    return (
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('grid-template-columns', 'subgrid')
    );
  }

  /**
   * ASCII-lowercase trim for MathML enumerated values.
   * @param {string} s
   * @returns {string}
   */
  function normToken(s) {
    return s.trim().toLowerCase();
  }

  /**
   * Split a MathML-style attribute list on whitespace (commas become spaces first).
   * @param {string | null | undefined} raw
   * @returns {string[]}
   */
  function parseSpaceList(raw) {
    if (raw == null || String(raw).trim() === '') return [];
    return String(raw)
      .trim()
      .replace(/,/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
  }

  /**
   * @param {string[]} list
   * @param {number} index
   * @param {string} fallback
   * @returns {string}
   */
  function pickListEntry(list, index, fallback) {
    if (!list.length) return fallback;
    if (index < list.length) return list[index];
    return list[list.length - 1];
  }

  /**
   * @param {string} token
   * @param {readonly string[]} allowed
   * @param {string} fallback
   * @returns {string}
   */
  function normalizeEnum(token, allowed, fallback) {
    const t = normToken(token);
    for (const a of allowed) {
      if (t === a) return a;
    }
    return fallback;
  }

  /**
   * @param {string | null | undefined} raw
   * @param {string} fallback
   * @returns {string[]}
   */
  function parseLineList(raw, fallback) {
    const parts = parseSpaceList(raw);
    if (!parts.length) return [fallback];
    return parts.map((p) => normalizeEnum(p, LINESTYLE_VALUES, 'none'));
  }

  /**
   * @param {string[]} list
   * @returns {boolean}
   */
  function lineListHasVisible(list) {
    return list.some((t) => t !== 'none');
  }

  /**
   * Build a 1×2 {@code mtable} (one {@code mtr}, two {@code mtd}) for probing native {@code columnspacing}.
   * @param {string} columnspacing
   * @returns {Element}
   */
  function buildColumnspacingProbeMtable(columnspacing) {
    const tbl = document.createElementNS(MATHML_NS, 'mtable');
    tbl.setAttribute('columnspacing', columnspacing);
    const tr = document.createElementNS(MATHML_NS, 'mtr');
    for (let i = 0; i < 2; i++) {
      const td = document.createElementNS(MATHML_NS, 'mtd');
      const mi = document.createElementNS(MATHML_NS, 'mi');
      mi.textContent = String.fromCharCode(97 + i);
      td.appendChild(mi);
      tr.appendChild(td);
    }
    tbl.appendChild(tr);
    return tbl;
  }

  /**
   * Lay out a probe {@code mtable} off-screen and return its border-box width (CSS pixels).
   * @param {string} columnspacing
   * @returns {number}
   */
  function measureProbeMtableWidth(columnspacing) {
    const math = document.createElementNS(MATHML_NS, 'math');
    math.setAttribute('display', 'block');
    Object.assign(/** @type {HTMLElement} */ (math).style, {
      position: 'absolute',
      left: '-9999px',
      top: '0',
      visibility: 'hidden',
      pointerEvents: 'none',
    });
    const mtable = buildColumnspacingProbeMtable(columnspacing);
    math.appendChild(mtable);
    document.body.appendChild(math);
    forceLayout(math);
    const w = mtable.getBoundingClientRect().width;
    math.remove();
    return w;
  }

  /**
   * Whether the engine already lays out MathML 4–style {@code mtable} presentation attributes (e.g.
   * {@code columnspacing}). Probed once: a 1×2 table with {@code columnspacing="3em"} should be wider
   * than with {@code columnspacing="0em"}; if widths match, assume attributes are ignored and the polyfill
   * is needed.
   * @returns {boolean}
   */
  function detectNativeMtablePresentationAttrs() {
    if (nativeMtablePresentationAttrsCache !== null) {
      return nativeMtablePresentationAttrsCache;
    }
    if (typeof document === 'undefined' || !document.body) {
      return false;
    }
    try {
      const w0 = measureProbeMtableWidth('0em');
      const w3 = measureProbeMtableWidth('3em');
      nativeMtablePresentationAttrsCache = w3 - w0 > 1;
    } catch {
      nativeMtablePresentationAttrsCache = false;
    }
    return nativeMtablePresentationAttrsCache;
  }

  /**
   * Whether {@code mtable@side} with {@code mlabeledtr} places the label {@code mtd} on the correct side
   * of the equation {@code mtd}s (probed once with a 1×2 labeled row: label first, then equation, in
   * document order).
   * @returns {boolean}
   */
  function detectNativeMlabeledtrSideLayout() {
    if (nativeMlabeledtrSideLayoutCache !== null) {
      return nativeMlabeledtrSideLayoutCache;
    }
    if (typeof document === 'undefined' || !document.body) {
      nativeMlabeledtrSideLayoutCache = false;
      return false;
    }
    try {
      nativeMlabeledtrSideLayoutCache =
        probeMlabeledtrSideLayout('right') && probeMlabeledtrSideLayout('left');
    } catch {
      nativeMlabeledtrSideLayoutCache = false;
    }
    return nativeMlabeledtrSideLayoutCache;
  }

  /**
   * @param {'left' | 'right'} side
   * @returns {boolean}
   */
  function probeMlabeledtrSideLayout(side) {
    const math = document.createElementNS(MATHML_NS, 'math');
    math.setAttribute('display', 'block');
    Object.assign(/** @type {HTMLElement} */ (math).style, {
      position: 'absolute',
      left: '-9999px',
      top: '0',
      visibility: 'hidden',
      pointerEvents: 'none',
    });
    const mtable = document.createElementNS(MATHML_NS, 'mtable');
    mtable.setAttribute('side', side);
    const mlabeledtr = document.createElementNS(MATHML_NS, 'mlabeledtr');
    const mtdLabel = document.createElementNS(MATHML_NS, 'mtd');
    const tL = document.createElementNS(MATHML_NS, 'mtext');
    tL.textContent = 'L';
    mtdLabel.appendChild(tL);
    const mtdEq = document.createElementNS(MATHML_NS, 'mtd');
    const mi = document.createElementNS(MATHML_NS, 'mi');
    mi.textContent = 'E';
    mtdEq.appendChild(mi);
    mlabeledtr.appendChild(mtdLabel);
    mlabeledtr.appendChild(mtdEq);
    mtable.appendChild(mlabeledtr);
    math.appendChild(mtable);
    document.body.appendChild(math);
    forceLayout(math);
    const rL = mtdLabel.getBoundingClientRect();
    const rE = mtdEq.getBoundingClientRect();
    math.remove();
    const gap = 0.5;
    if (side === 'right') {
      return rE.left + gap < rL.left;
    }
    return rL.left + gap < rE.left;
  }

  /**
   * Vertical placement for {@code display:flex; flex-direction: column} on {@code mtd} when the cell
   * is stretched in the row grid (avoids {@code align-self: end} fighting {@code align-items: first baseline}
   * on {@code mtr} for tall cells).
   * @param {string} rowalign
   * @returns {string}
   */
  function rowalignToFlexMainJustify(rowalign) {
    const v = normalizeEnum(rowalign, ROWALIGN_VALUES, 'baseline');
    if (v === 'top') return 'flex-start';
    if (v === 'bottom') return 'flex-end';
    if (v === 'center') return 'center';
    return 'flex-start';
  }

  /**
   * True if {@code el} is a leading zero-sized {@code mspace} used as a baseline probe.
   * @param {Element | null} el
   * @returns {boolean}
   */
  function isZeroBaselineProbe(el) {
    if (!el || el.namespaceURI !== MATHML_NS || el.localName !== 'mspace') return false;
    const w = normToken(el.getAttribute('width') ?? '0');
    const h = normToken(el.getAttribute('height') ?? '0');
    const d = normToken(el.getAttribute('depth') ?? '0');
    return w === '0' && h === '0' && d === '0';
  }

  /**
   * Insert a leading {@code <mspace width="0" height="0" depth="0"/>} in {@code mrow} when missing,
   * so {@link runLinedMtdVerticalLayout} can read the row’s math baseline.
   * @param {Element} mrow
   * @returns {void}
   */
  function ensureLeadingBaselineProbe(mrow) {
    if (isZeroBaselineProbe(mrow.firstElementChild)) return;
    const doc = mrow.ownerDocument;
    if (!doc) return;
    const sp = doc.createElementNS(MATHML_NS, 'mspace');
    sp.setAttribute('width', '0');
    sp.setAttribute('height', '0');
    sp.setAttribute('depth', '0');
    mrow.insertBefore(sp, mrow.firstChild);
  }

  /**
   * @param {Element} mtd
   * @returns {Element | null}
   */
  function getFirstMrowChild(mtd) {
    const el = mtd.firstElementChild;
    if (!el || el.namespaceURI !== MATHML_NS || el.localName !== 'mrow') return null;
    return el;
  }

  /**
   * Effective MathML {@code rowalign} for one cell: {@code mtable} list (one entry per row, last
   * repeated), then {@code mtr} list (one entry per column in that row, last repeated), then {@code mtd}
   * (list applies to the cell; a single-column {@code mtd} uses the first entry).
   * @param {Element} mtd
   * @param {number} rowIndex
   * @param {number} colIndex
   * @param {string[]} mtableRowalign
   * @param {Element | null} mtr
   * @param {Element | null} mtable Used to map the label column to list index {@code n−1} for {@code mtr} lists.
   * @returns {string}
   */
  function resolveEffectiveRowalign(mtd, rowIndex, colIndex, mtableRowalign, mtr, mtable) {
    const listCol =
      mtable && mtr ? presentationColumnListIndex(mtd, colIndex, mtable, mtr) : colIndex;
    let ra = pickListEntry(mtableRowalign, rowIndex, 'baseline');
    if (mtr) {
      const mtrRaList = parseSpaceList(mtr.getAttribute('rowalign'));
      if (mtrRaList.length) {
        ra = normalizeEnum(
          pickListEntry(mtrRaList, listCol, ra),
          ROWALIGN_VALUES,
          ra
        );
      }
    }
    const mtdRaRaw = mtd.getAttribute('rowalign');
    if (mtdRaRaw != null && String(mtdRaRaw).trim() !== '') {
      const mtdRaList = parseSpaceList(mtdRaRaw);
      if (mtdRaList.length) {
        ra = normalizeEnum(pickListEntry(mtdRaList, 0, ra), ROWALIGN_VALUES, ra);
      }
    }
    return normalizeEnum(ra, ROWALIGN_VALUES, 'baseline');
  }

  /**
   * Effective MathML {@code columnalign} for one cell: {@code mtable} list (one entry per column, last
   * repeated), then {@code mtr} list (one entry per column in that row, last repeated), then {@code mtd}
   * (list applies to the cell; a single-column {@code mtd} uses the first entry).
   * @param {Element} mtd
   * @param {number} colIndex Physical column index.
   * @param {string[]} mtableColumnalign
   * @param {Element | null} mtr
   * @param {Element | null} mtable Label column maps to list index {@code n−1} (does not consume the first entry).
   * @returns {string}
   */
  function resolveEffectiveColumnalign(mtd, colIndex, mtableColumnalign, mtr, mtable) {
    const listCol =
      mtable && mtr ? presentationColumnListIndex(mtd, colIndex, mtable, mtr) : colIndex;
    let ca = pickListEntry(mtableColumnalign, listCol, 'center');
    if (mtr) {
      const mtrCaList = parseSpaceList(mtr.getAttribute('columnalign'));
      if (mtrCaList.length) {
        ca = normalizeEnum(
          pickListEntry(mtrCaList, listCol, ca),
          COLUMNALIGN_VALUES,
          ca
        );
      }
    }
    const mtdCaRaw = mtd.getAttribute('columnalign');
    if (mtdCaRaw != null && String(mtdCaRaw).trim() !== '') {
      const mtdCaList = parseSpaceList(mtdCaRaw);
      if (mtdCaList.length) {
        ca = normalizeEnum(pickListEntry(mtdCaList, 0, ca), COLUMNALIGN_VALUES, ca);
      }
    }
    return normalizeEnum(ca, COLUMNALIGN_VALUES, 'center');
  }

  /**
   * Math axis height (baseline → axis, in CSS px): distance from an {@code mrow} baseline (from a
   * leading zero-sized {@code mspace}) to the vertical center of {@code <mo>U+2212</mo>} (MINUS
   * SIGN), which tracks the math axis in typical fonts.
   *
   * @param {Element} mtable source for {@code displaystyle} on the probe {@code math} element
   * @returns {number | null} positive pixels, or {@code null} if measurement is unavailable
   */
  function measureMathAxisHeightPxFromMinusU2212(mtable) {
    const doc = mtable.ownerDocument;
    if (!doc || !doc.body) return null;
    const math = doc.createElementNS(MATHML_NS, 'math');
    math.setAttribute('display', 'inline');
    const rawDs = mtable.getAttribute('displaystyle');
    if (rawDs != null && String(rawDs).trim() !== '') {
      math.setAttribute('displaystyle', parseBooleanAttr(rawDs, false) ? 'true' : 'false');
    } else {
      math.setAttribute('displaystyle', 'false');
    }
    Object.assign(/** @type {HTMLElement} */ (math).style, {
      position: 'absolute',
      left: '-9999px',
      top: '0',
      visibility: 'hidden',
      pointerEvents: 'none',
    });
    const mrow = doc.createElementNS(MATHML_NS, 'mrow');
    const mspace = doc.createElementNS(MATHML_NS, 'mspace');
    mspace.setAttribute('width', '0');
    mspace.setAttribute('height', '0');
    mspace.setAttribute('depth', '0');
    const mo = doc.createElementNS(MATHML_NS, 'mo');
    mo.textContent = '\u2212';
    mrow.appendChild(mspace);
    mrow.appendChild(mo);
    math.appendChild(mrow);
    doc.body.appendChild(math);
    forceLayout(math);
    const baselineY = mspace.getBoundingClientRect().top;
    const moRect = mo.getBoundingClientRect();
    if (!(moRect.height > 0)) {
      math.remove();
      return null;
    }
    const axisCenterY = moRect.top + moRect.height / 2;
    const axisHeightPx = baselineY - axisCenterY;
    math.remove();
    if (!Number.isFinite(axisHeightPx) || axisHeightPx <= 0) return null;
    return axisHeightPx;
  }

  /**
   * @param {string} columnalign
   * @returns {string}
   */
  function columnalignToJustifySelf(columnalign) {
    const v = normalizeEnum(columnalign, COLUMNALIGN_VALUES, 'center');
    if (v === 'left') return 'start';
    if (v === 'right') return 'end';
    return 'center';
  }

  /**
   * @param {string} columnalign
   * @returns {'left' | 'center' | 'right'}
   */
  function columnalignToTextAlign(columnalign) {
    const v = normalizeEnum(columnalign, COLUMNALIGN_VALUES, 'center');
    if (v === 'left') return 'left';
    if (v === 'right') return 'right';
    return 'center';
  }

  /**
   * {@code justify-content} on a row-direction flex {@code mtd}, or {@code align-items} (cross axis)
   * on a column-direction flex {@code mtd} when internal grid lines are visible.
   * @param {string} columnalign
   * @returns {string}
   */
  function columnalignToJustifyContent(columnalign) {
    const v = normalizeEnum(columnalign, COLUMNALIGN_VALUES, 'center');
    if (v === 'left') return 'flex-start';
    if (v === 'right') return 'flex-end';
    return 'center';
  }

  /**
   * @typedef {Object} PlacedCell
   * @property {Element} mtd
   * @property {number} row
   * @property {number} col
   */

  /**
   * Wrap an {@code mtd}'s contents in an explicit {@code <mrow>} when it has more than one
   * element child, so the MathML inferred-mrow becomes explicit. Chrome drops the implicit row
   * (children render stacked) once an ancestor has {@code display: grid}, which the polyfill
   * sets on each {@code mtr}; an explicit {@code mrow} renders horizontally regardless.
   *
   * When there is exactly one MathML element child that is not already an {@code mrow}, wrap it in
   * an {@code mrow} for the same reason.
   *
   * A leading zero {@code mspace} is inserted into each explicit {@code mrow} when missing so
   * {@link runLinedMtdVerticalLayout} can read the math baseline when internal lines are on.
   * @param {Element} mtd
   * @returns {void}
   */
  function wrapMtdInferredMrow(mtd) {
    const elementKids = Array.from(mtd.children);
    if (elementKids.length >= 2) {
      const doc = mtd.ownerDocument;
      if (!doc) return;
      const mrow = doc.createElementNS(MATHML_NS, 'mrow');
      while (mtd.firstChild) {
        mrow.appendChild(mtd.firstChild);
      }
      mtd.appendChild(mrow);
    } else if (elementKids.length === 1) {
      const only = elementKids[0];
      if (only.namespaceURI === MATHML_NS && only.localName !== 'mrow') {
        const doc = mtd.ownerDocument;
        if (!doc) return;
        const mrow = doc.createElementNS(MATHML_NS, 'mrow');
        mtd.replaceChild(mrow, only);
        mrow.appendChild(only);
      }
    }
    const inner = mtd.firstElementChild;
    if (inner && inner.namespaceURI === MATHML_NS && inner.localName === 'mrow') {
      ensureLeadingBaselineProbe(inner);
    }
  }

  /**
   * @param {string | null | undefined} raw
   * @returns {'left' | 'right'}
   */
  function normalizeMtableSide(raw) {
    const s = normToken(raw || 'right');
    if (s === 'left' || s === 'right') return s;
    return 'right';
  }

  /**
   * Index into {@code mtable} / {@code mtr} column-wise token lists ({@code columnalign}, {@code mtr}
   * {@code rowalign}, {@code columnwidth}, etc.): equation columns use consecutive indices; the label
   * column (number or empty padding) uses index {@code n−1} so it does not consume the first list entry.
   * @param {Element} mtd
   * @param {number} physicalCol
   * @param {Element | null} mtable
   * @param {Element | null} mtr
   * @returns {number}
   */
  function presentationColumnListIndex(mtd, physicalCol, mtable, mtr) {
    if (!mtable || !mtable.hasAttribute('data-mlabeledtr-expanded')) return physicalCol;
    if (!mtr || mtr.namespaceURI !== MATHML_NS || mtr.localName !== 'mtr') return physicalCol;
    const n = Array.from(mtr.children).filter(
      (c) => c.namespaceURI === MATHML_NS && c.localName === 'mtd'
    ).length;
    if (n < 2) return physicalCol;
    const side = normalizeMtableSide(mtable.getAttribute('side'));
    const labelCol = side === 'right' ? n - 1 : 0;
    if (physicalCol === labelCol) return n - 1;
    if (side === 'left') return physicalCol - 1;
    return physicalCol;
  }

  /**
   * Rewrite {@code rowalign} / {@code columnalign} on an {@code mtr} converted from {@code mlabeledtr}.
   * List entries on {@code mlabeledtr} apply to <em>equation</em> {@code mtd}s only (not the label); the label
   * column uses {@code mtable} defaults for that row/column. Tokens are ordered for final DOM column order
   * (label first or last per {@code side}).
   * @param {Element} mtable
   * @param {Element} mtr
   * @param {number} rowIndex0 0-based row index among {@code mtable} children (before expansion).
   * @param {'left' | 'right'} side
   * @param {number} kEq Number of equation cells (total {@code mtd} minus label).
   * @returns {void}
   */
  function rewriteMlabeledtrRowPresentationAttrs(mtable, mtr, rowIndex0, side, kEq) {
    const { rowalign: mtableRA, columnalign: mtableCA } = readMtableAlignLists(mtable);
    const rowFB = pickListEntry(mtableRA, rowIndex0, 'baseline');
    const labelDomCol = side === 'right' ? kEq : 0;
    const labelRA = normalizeEnum(rowFB, ROWALIGN_VALUES, 'baseline');
    const labelCA = normalizeEnum(
      pickListEntry(mtableCA, labelDomCol, 'center'),
      COLUMNALIGN_VALUES,
      'center'
    );

    /** @param {'rowalign' | 'columnalign'} which */
    const build = (which) => {
      const attr = which === 'rowalign' ? 'rowalign' : 'columnalign';
      if (!mtr.hasAttribute(attr)) return null;
      const raw = mtr.getAttribute(attr);
      if (raw == null || String(raw).trim() === '') return null;
      const list = parseSpaceList(raw);
      const values = which === 'rowalign' ? ROWALIGN_VALUES : COLUMNALIGN_VALUES;
      const eqParts = [];
      for (let i = 0; i < kEq; i++) {
        const mtableCol = side === 'right' ? i : i + 1;
        const fb = which === 'rowalign' ? rowFB : pickListEntry(mtableCA, mtableCol, 'center');
        const picked = list.length ? pickListEntry(list, i, fb) : fb;
        eqParts.push(normalizeEnum(picked, values, fb));
      }
      const labelTok = which === 'rowalign' ? labelRA : labelCA;
      const ordered = side === 'right' ? [...eqParts, labelTok] : [labelTok, ...eqParts];
      return ordered.join(' ');
    };

    const ra = build('rowalign');
    const ca = build('columnalign');
    if (ra != null) mtr.setAttribute('rowalign', ra);
    if (ca != null) mtr.setAttribute('columnalign', ca);
  }

  /**
   * Add {@code :equation-label} to label {@code mtd} intent (merge-safe with existing intent).
   * @param {Element} mtd
   * @returns {void}
   */
  function addEquationLabelIntent(mtd) {
    if (!mtd.hasAttribute('intent')) {
      mtd.setAttribute('intent', ':equation-label');
      return;
    }
    let intentValue = mtd.getAttribute('intent') || '';
    const iOpenParen = intentValue.indexOf('(');
    const head = iOpenParen === -1 ? intentValue : intentValue.substring(0, iOpenParen);
    if (head.includes(':equation-label')) {
      return;
    }
    intentValue = head + ':equation-label' + intentValue.substring(head.length);
    mtd.setAttribute('intent', intentValue);
  }

  /**
   * Replace each {@code mlabeledtr} with an {@code mtr} and pad plain {@code mtr} rows with an empty
   * label {@code mtd} so column counts match. Must run before {@link listTableRowsAndCells}.
   * @param {Element} mtable
   * @returns {Element}
   */
  function expandMlabeledtrRows(mtable) {
    if (!mtable || mtable.localName !== 'mtable' || mtable.namespaceURI !== MATHML_NS) {
      return mtable;
    }

    const topRows = Array.from(mtable.children);
    const hasLabeled = topRows.some(
      (n) => n.namespaceURI === MATHML_NS && n.localName === 'mlabeledtr'
    );
    if (!hasLabeled) {
      mtable.removeAttribute('data-mlabeledtr-expanded');
      return mtable;
    }

    mtable.setAttribute('data-mlabeledtr-expanded', '');
    const doc = mtable.ownerDocument;
    if (!doc) return mtable;

    const side = normalizeMtableSide(mtable.getAttribute('side'));
    const emptyColumnEntry = doc.createElementNS(MATHML_NS, 'mtd');
    emptyColumnEntry.setAttribute('intent', ':no-equation-label');

    for (let rowIndex0 = 0; rowIndex0 < topRows.length; rowIndex0++) {
      const row = topRows[rowIndex0];
      if (row.namespaceURI !== MATHML_NS) continue;

      if (row.localName === 'mlabeledtr') {
        const label = row.firstElementChild;
        if (!label) continue;
        addEquationLabelIntent(/** @type {Element} */ (label));

        const newRow = doc.createElementNS(MATHML_NS, 'mtr');
        for (const attr of row.attributes) {
          newRow.setAttribute(attr.name, attr.value);
        }

        const leadIdx = side === 'left' ? 0 : 1;
        const lead = row.children[leadIdx];
        if (lead) newRow.appendChild(lead);
        while (row.firstChild) {
          newRow.appendChild(row.firstChild);
        }
        if (side === 'right') {
          newRow.appendChild(label);
        }

        const numCells = Array.from(newRow.children).filter(
          (c) => c.namespaceURI === MATHML_NS && c.localName === 'mtd'
        ).length;
        const kEq = numCells - 1;
        if (kEq >= 1) {
          rewriteMlabeledtrRowPresentationAttrs(mtable, newRow, rowIndex0, side, kEq);
        }

        row.replaceWith(newRow);
      } else if (row.localName === 'mtr') {
        const newColEntry = /** @type {Element} */ (emptyColumnEntry.cloneNode(false));
        if (side === 'right') {
          row.appendChild(newColEntry);
        } else {
          row.insertBefore(newColEntry, row.firstChild);
        }
      }
    }

    return mtable;
  }

  /** Presentation attributes moved from outer {@code mtable} to the inner equation-only {@code mtable}. */
  const MTABLE_LAYOUT_ATTRS_EQUATION_ONLY_FOR_NATIVE_WRAP = [
    'frame',
    'framespacing',
    'rowlines',
    'columnlines',
    'columnspacing',
    'equalcolumns',
    'columnwidth',
    'columnalign',
    'width',
  ];

  /** Per-row presentation attributes mirrored on both inner equation and label {@code mtable}s. */
  const MTABLE_LAYOUT_ATTRS_SHARED_FOR_NATIVE_WRAP = [
    'rowspacing',
    'rowalign',
    'equalrows',
    'displaystyle',
  ];

  /**
   * Build the per-row {@code rowalign} attributes for the split row pair when wrapping an expanded
   * {@code mlabeledtr} table. Equation row gets a list with the label-column entry removed; label row
   * gets the single label-column entry. When the source {@code mtr} has no {@code rowalign}, both
   * return {@code null} (no attribute set).
   * @param {Element} oldRow
   * @param {number} totalCols Total physical columns in {@code oldRow} (label + equation columns).
   * @param {number} labelCol Physical index of the label column.
   * @returns {{ equationRowalign: string | null, labelRowalign: string | null }}
   */
  function splitRowalignForWrappedMlabeledtr(oldRow, totalCols, labelCol) {
    if (!oldRow.hasAttribute('rowalign')) {
      return { equationRowalign: null, labelRowalign: null };
    }
    const raw = oldRow.getAttribute('rowalign');
    if (raw == null || String(raw).trim() === '') {
      return { equationRowalign: null, labelRowalign: null };
    }
    const tokens = parseSpaceList(raw);
    if (!tokens.length) {
      return { equationRowalign: null, labelRowalign: null };
    }
    const labelTok = normalizeEnum(
      pickListEntry(tokens, labelCol, 'baseline'),
      ROWALIGN_VALUES,
      'baseline'
    );
    const eqTokens = [];
    for (let i = 0; i < totalCols; i++) {
      if (i === labelCol) continue;
      eqTokens.push(
        normalizeEnum(pickListEntry(tokens, i, 'baseline'), ROWALIGN_VALUES, 'baseline')
      );
    }
    return {
      equationRowalign: eqTokens.length ? eqTokens.join(' ') : null,
      labelRowalign: labelTok,
    };
  }

  /**
   * Insert a leading {@code <mrow>} with a zero baseline probe into an {@code mtd} when missing so
   * baseline-sync measurements work. Empty {@code mtd}s (e.g. {@code :no-equation-label} padding cells)
   * get a fresh {@code mrow + mspace}; multi-element or single non-{@code mrow} content goes through
   * {@link wrapMtdInferredMrow}; single existing {@code mrow} just gets its probe ensured.
   * @param {Element} mtd
   * @returns {void}
   */
  function ensureMtdHasBaselineProbeMrow(mtd) {
    const elementKids = Array.from(mtd.children);
    if (elementKids.length === 0) {
      const doc = mtd.ownerDocument;
      if (!doc) return;
      const mrow = doc.createElementNS(MATHML_NS, 'mrow');
      mtd.appendChild(mrow);
      ensureLeadingBaselineProbe(mrow);
      return;
    }
    wrapMtdInferredMrow(mtd);
  }

  /**
   * When the UA uses native {@code mtable} spacing but {@code mlabeledtr} was expanded to {@code mtr},
   * {@code frame} / {@code rowlines} / {@code columnlines} on the outer table still span the label column.
   * Replace the flat row grid with one wrapper {@code mtr} and two {@code mtd}s: an inner equation
   * {@code mtable} (receives equation-only layout attributes) and an inner label {@code mtable} (one
   * column, one row per original row). Per-row attributes ({@code rowspacing}, {@code rowalign},
   * {@code equalrows}, {@code displaystyle}) go to both inner mtables so row gaps and per-row alignment
   * track each other. A {@link scheduleWrappedMlabeledtrBaselineSync} pass equalizes per-row baselines
   * after layout (multiple labels with different row heights all stay glued to their equation rows).
   * Removes {@code data-mlabeledtr-expanded}.
   * @param {Element} mtable
   * @returns {void}
   */
  function wrapExpandedMtableForNativeEquationLabelSplit(mtable) {
    if (!mtable || mtable.localName !== 'mtable' || mtable.namespaceURI !== MATHML_NS) {
      return;
    }
    if (!mtable.hasAttribute('data-mlabeledtr-expanded')) {
      return;
    }
    if (!detectNativeMtablePresentationAttrs()) {
      return;
    }

    const doc = mtable.ownerDocument;
    if (!doc) return;

    const oldRows = Array.from(mtable.children).filter(
      (n) => n.namespaceURI === MATHML_NS && n.localName === 'mtr'
    );
    const n = maxColumnCount(oldRows);
    // Total columns = 1 label + (# equation columns). Wrapping needs at least one equation column.
    const equationColCount = n - 1;
    if (oldRows.length === 0 || equationColCount < 1) {
      mtable.removeAttribute('data-mlabeledtr-expanded');
      return;
    }

    const side = normalizeMtableSide(mtable.getAttribute('side'));
    const labelCol = side === 'right' ? n - 1 : 0;

    for (const oldRow of oldRows) {
      const k = Array.from(oldRow.children).filter(
        (c) => c.namespaceURI === MATHML_NS && c.localName === 'mtd'
      ).length;
      if (k !== n) {
        return;
      }
    }

    const innerMtable = doc.createElementNS(MATHML_NS, 'mtable');
    const labelMtable = doc.createElementNS(MATHML_NS, 'mtable');
    innerMtable.setAttribute('data-mlabeledtr-equation-table', '');
    labelMtable.setAttribute('data-mlabeledtr-label-table', '');

    for (const oldRow of oldRows) {
      const cells = Array.from(oldRow.children).filter(
        (c) => c.namespaceURI === MATHML_NS && c.localName === 'mtd'
      );

      const eqRow = doc.createElementNS(MATHML_NS, 'mtr');
      const labRow = doc.createElementNS(MATHML_NS, 'mtr');
      const { equationRowalign, labelRowalign } = splitRowalignForWrappedMlabeledtr(
        oldRow,
        n,
        labelCol
      );
      if (equationRowalign) eqRow.setAttribute('rowalign', equationRowalign);
      if (labelRowalign) labRow.setAttribute('rowalign', labelRowalign);

      for (let i = 0; i < cells.length; i++) {
        if (i === labelCol) {
          labRow.appendChild(cells[i]);
        } else {
          eqRow.appendChild(cells[i]);
        }
      }
      innerMtable.appendChild(eqRow);
      labelMtable.appendChild(labRow);
    }

    for (const name of MTABLE_LAYOUT_ATTRS_EQUATION_ONLY_FOR_NATIVE_WRAP) {
      if (!mtable.hasAttribute(name)) continue;
      const v = mtable.getAttribute(name);
      if (v != null) innerMtable.setAttribute(name, v);
      mtable.removeAttribute(name);
    }
    for (const name of MTABLE_LAYOUT_ATTRS_SHARED_FOR_NATIVE_WRAP) {
      if (!mtable.hasAttribute(name)) continue;
      const v = mtable.getAttribute(name);
      if (v == null) continue;
      innerMtable.setAttribute(name, v);
      labelMtable.setAttribute(name, v);
      mtable.removeAttribute(name);
    }
    mtable.removeAttribute('side');
    mtable.removeAttribute('data-mlabeledtr-expanded');

    while (mtable.firstChild) {
      mtable.removeChild(mtable.firstChild);
    }

    for (const mtr of innerMtable.children) {
      if (mtr.namespaceURI !== MATHML_NS || mtr.localName !== 'mtr') continue;
      for (const mtd of mtr.children) {
        if (mtd.namespaceURI === MATHML_NS && mtd.localName === 'mtd') {
          ensureMtdHasBaselineProbeMrow(/** @type {Element} */ (mtd));
        }
      }
    }
    for (const mtr of labelMtable.children) {
      if (mtr.namespaceURI !== MATHML_NS || mtr.localName !== 'mtr') continue;
      for (const mtd of mtr.children) {
        if (mtd.namespaceURI === MATHML_NS && mtd.localName === 'mtd') {
          ensureMtdHasBaselineProbeMrow(/** @type {Element} */ (mtd));
        }
      }
    }

    const wrapRow = doc.createElementNS(MATHML_NS, 'mtr');
    const mtdEq = doc.createElementNS(MATHML_NS, 'mtd');
    const mtdLb = doc.createElementNS(MATHML_NS, 'mtd');
    mtdEq.appendChild(innerMtable);
    mtdLb.appendChild(labelMtable);
    if (side === 'right') {
      wrapRow.appendChild(mtdEq);
      wrapRow.appendChild(mtdLb);
    } else {
      wrapRow.appendChild(mtdLb);
      wrapRow.appendChild(mtdEq);
    }
    mtable.appendChild(wrapRow);

    scheduleWrappedMlabeledtrBaselineSync(mtable);
  }

  /** @type {WeakMap<Element, ResizeObserver>} */
  const wrappedMlabeledtrResizeObservers = new WeakMap();

  /**
   * Find the inner equation / label {@code mtable} produced by
   * {@link wrapExpandedMtableForNativeEquationLabelSplit}.
   * @param {Element} outerMtable
   * @param {string} marker {@code data-mlabeledtr-equation-table} or {@code data-mlabeledtr-label-table}
   * @returns {Element | null}
   */
  function findWrappedInnerMtable(outerMtable, marker) {
    const wrapRow = outerMtable.firstElementChild;
    if (!wrapRow) return null;
    for (const mtd of wrapRow.children) {
      if (mtd.namespaceURI !== MATHML_NS || mtd.localName !== 'mtd') continue;
      const inner = mtd.firstElementChild;
      if (
        inner &&
        inner.namespaceURI === MATHML_NS &&
        inner.localName === 'mtable' &&
        inner.hasAttribute(marker)
      ) {
        return /** @type {Element} */ (inner);
      }
    }
    return null;
  }

  /**
   * Reset per-row baseline-sync adjustments (leading {@code mrow} {@code margin-top} and the trailing
   * descent {@code mspace}) so a fresh measurement reflects natural row heights.
   * @param {Element[]} mtrs
   * @returns {void}
   */
  function resetWrappedMlabeledtrSyncOnRows(mtrs) {
    for (const mtr of mtrs) {
      for (const mtd of mtr.children) {
        if (mtd.namespaceURI !== MATHML_NS || mtd.localName !== 'mtd') continue;
        const mrow = getFirstMrowChild(/** @type {Element} */ (mtd));
        if (!mrow) continue;
        /** @type {HTMLElement} */ (mrow).style.marginTop = '';
        const last = mrow.lastElementChild;
        if (
          last &&
          last.namespaceURI === MATHML_NS &&
          last.localName === 'mspace' &&
          last.hasAttribute('data-mlabeledtr-descent-pad')
        ) {
          last.remove();
        }
      }
    }
  }

  /**
   * Measure the row's natural ascent (rect top → baseline probe top) and descent (probe top → rect
   * bottom) using the first MathML {@code mtd} that has a leading baseline probe. Returns zeros when no
   * usable probe is found.
   * @param {Element} mtr
   * @returns {{ ascent: number, descent: number }}
   */
  function measureMtrBaselineGeometry(mtr) {
    for (const mtd of mtr.children) {
      if (mtd.namespaceURI !== MATHML_NS || mtd.localName !== 'mtd') continue;
      const mrow = getFirstMrowChild(/** @type {Element} */ (mtd));
      if (!mrow) continue;
      const probe = mrow.firstElementChild;
      if (!isZeroBaselineProbe(probe)) continue;
      const mtdRect = /** @type {Element} */ (mtd).getBoundingClientRect();
      const probeRect = /** @type {Element} */ (probe).getBoundingClientRect();
      const ascent = Math.max(0, probeRect.top - mtdRect.top);
      const descent = Math.max(0, mtdRect.bottom - probeRect.top);
      return { ascent, descent };
    }
    return { ascent: 0, descent: 0 };
  }

  /**
   * Apply baseline-sync adjustments: shift each cell's leading {@code mrow} down by
   * {@code ascent - ownAscent} via {@code margin-top}, and append a trailing {@code <mspace depth>} of
   * {@code descent - ownDescent} so the row's bottom extends to the unified row height.
   * @param {Element} mtr
   * @param {number} ascent Unified row ascent (px).
   * @param {number} descent Unified row descent (px).
   * @param {number} ownAscent Row's own ascent before adjustment (px).
   * @param {number} ownDescent Row's own descent before adjustment (px).
   * @returns {void}
   */
  function applyWrappedMlabeledtrRowSync(mtr, ascent, descent, ownAscent, ownDescent) {
    const dyAscent = Math.max(0, ascent - ownAscent);
    const dyDescent = Math.max(0, descent - ownDescent);
    for (const mtd of mtr.children) {
      if (mtd.namespaceURI !== MATHML_NS || mtd.localName !== 'mtd') continue;
      const mrow = getFirstMrowChild(/** @type {Element} */ (mtd));
      if (!mrow) continue;
      /** @type {HTMLElement} */ (mrow).style.marginTop = dyAscent > 0 ? `${dyAscent}px` : '';
      if (dyDescent > 0) {
        const doc = mtd.ownerDocument;
        if (!doc) continue;
        const sp = doc.createElementNS(MATHML_NS, 'mspace');
        sp.setAttribute('width', '0');
        sp.setAttribute('height', '0');
        sp.setAttribute('depth', `${dyDescent}px`);
        sp.setAttribute('data-mlabeledtr-descent-pad', '');
        mrow.appendChild(sp);
      }
    }
  }

  /**
   * Per-row baseline + height sync for a wrapped {@code mlabeledtr} table on the native path. For each
   * row, equalize ascent (row top → baseline) and descent (baseline → row bottom) between the equation
   * and label inner {@code mtable}s so the label sits on its equation row's baseline regardless of
   * mismatched row content heights or differing baselines.
   * @param {Element} outerMtable
   * @returns {void}
   */
  function runWrappedMlabeledtrBaselineSync(outerMtable) {
    if (!outerMtable || !outerMtable.isConnected) return;
    const eqMtable = findWrappedInnerMtable(outerMtable, 'data-mlabeledtr-equation-table');
    const labMtable = findWrappedInnerMtable(outerMtable, 'data-mlabeledtr-label-table');
    if (!eqMtable || !labMtable) return;

    const eqRows = Array.from(eqMtable.children).filter(
      (n) => n.namespaceURI === MATHML_NS && n.localName === 'mtr'
    );
    const labRows = Array.from(labMtable.children).filter(
      (n) => n.namespaceURI === MATHML_NS && n.localName === 'mtr'
    );
    if (eqRows.length === 0 || eqRows.length !== labRows.length) return;

    resetWrappedMlabeledtrSyncOnRows(eqRows);
    resetWrappedMlabeledtrSyncOnRows(labRows);
    forceLayout(outerMtable);

    for (let i = 0; i < eqRows.length; i++) {
      const eqRow = eqRows[i];
      const labRow = labRows[i];
      const eqGeom = measureMtrBaselineGeometry(eqRow);
      const labGeom = measureMtrBaselineGeometry(labRow);
      const A = Math.max(eqGeom.ascent, labGeom.ascent);
      const D = Math.max(eqGeom.descent, labGeom.descent);
      applyWrappedMlabeledtrRowSync(eqRow, A, D, eqGeom.ascent, eqGeom.descent);
      applyWrappedMlabeledtrRowSync(labRow, A, D, labGeom.ascent, labGeom.descent);
    }
  }

  /**
   * Schedule {@link runWrappedMlabeledtrBaselineSync} on layout / size changes (double {@code rAF} on
   * setup plus a {@code ResizeObserver} on the outer table).
   * @param {Element} outerMtable
   * @returns {void}
   */
  function scheduleWrappedMlabeledtrBaselineSync(outerMtable) {
    const prev = wrappedMlabeledtrResizeObservers.get(outerMtable);
    if (prev) {
      prev.disconnect();
      wrappedMlabeledtrResizeObservers.delete(outerMtable);
    }
    const run = () => runWrappedMlabeledtrBaselineSync(outerMtable);
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => {
        requestAnimationFrame(run);
      });
      ro.observe(outerMtable);
      wrappedMlabeledtrResizeObservers.set(outerMtable, ro);
    }
    requestAnimationFrame(() => requestAnimationFrame(run));
  }

  /**
   * @param {Element} mtable
   * @returns {{ rows: Element[], placed: PlacedCell[] }}
   */
  function listTableRowsAndCells(mtable) {
    /** @type {Element[]} */
    const rows = Array.from(mtable.children).filter(
      (n) => n.namespaceURI === MATHML_NS && n.localName === 'mtr'
    );
    /** @type {PlacedCell[]} */
    const placed = [];

    for (let r = 0; r < rows.length; r++) {
      const rowEl = rows[r];
      const cells = Array.from(rowEl.children).filter(
        (n) => n.namespaceURI === MATHML_NS && n.localName === 'mtd'
      );
      let c = 0;
      for (const mtd of cells) {
        wrapMtdInferredMrow(mtd);
        placed.push({ mtd, row: r, col: c });
        c += 1;
      }
    }
    return { rows, placed };
  }

  /**
   * Parse {@code mtable@align}: {@code ("top"|"bottom"|"center"|"baseline"|"axis") rownumber?}.
   * Row number may be separated by spaces or commas (e.g. {@code "baseline 2"}, {@code "baseline,2"}).
   * @param {string | null | undefined} raw
   * @returns {{ mode: string, row1Based: number | null }}
   */
  function parseMtableAlign(raw) {
    if (raw == null || String(raw).trim() === '') {
      return { mode: 'axis', row1Based: null };
    }
    const parts = String(raw)
      .trim()
      .replace(/,/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
    if (!parts.length) {
      return { mode: 'axis', row1Based: null };
    }
    /** @type {number | null} */
    let row1Based = null;
    /** @type {string[]} */
    let modeParts = parts;
    if (parts.length >= 2) {
      const last = parts[parts.length - 1];
      if (/^-?\d+$/.test(last)) {
        row1Based = parseInt(last, 10);
        modeParts = parts.slice(0, -1);
      }
    }
    const modeToken = modeParts.join(' ');
    const mode = normalizeEnum(modeToken, ROWALIGN_VALUES, 'axis');
    return { mode, row1Based };
  }

  /**
   * @param {string | null | undefined} raw
   * @param {boolean} defaultVal
   * @returns {boolean}
   */
  function parseBooleanAttr(raw, defaultVal) {
    if (raw == null || String(raw).trim() === '') return defaultVal;
    const t = String(raw).trim().toLowerCase();
    if (t === 'true' || t === 'yes' || t === '1') return true;
    if (t === 'false' || t === 'no' || t === '0') return false;
    return defaultVal;
  }

  /**
   * @param {string | null | undefined} raw
   * @returns {[string, string]}
   */
  function parseFramespacing(raw) {
    const parts = parseSpaceList(raw);
    if (parts.length === 0) return ['0.4em', '0.5ex'];
    if (parts.length === 1) return [parts[0], parts[0]];
    return [parts[0], parts[1]];
  }

  /**
   * @param {Element} el
   * @param {string} extraCss
   * @returns {void}
   */
  function appendInlineStyle(el, extraCss) {
    const cur = el.getAttribute('style') || '';
    const t = cur.trim();
    const add = extraCss.trim();
    if (!add) return;
    el.setAttribute('style', t ? `${t}; ${add}` : add);
  }

  /**
   * Apply {@code frame} on {@code mtable}, internal {@code rowlines} as a full-width
   * {@code border-top} on each {@code mtr} after the first (or on equation {@code mtd}s only when
   * {@code data-mlabeledtr-expanded} is set), and {@code columnlines} as
   * {@code border-left} on {@code mtd} from the second column onward. When {@code internalLinesVisible}
   * is true and there is no frame, each {@code mtr} gets {@code min-width: 100%}. When there is a frame,
   * rows use negative margins equal to {@code framespacing} and {@code width: calc(100% + …)} so internal
   * rules meet the inner edge of the frame border (the grid extends into the padding band). With
   * {@code data-mlabeledtr-expanded} and a non-{@code none} {@code frame}, the outline is drawn on equation
   * {@code mtd}s only (see {@link appendEquationOnlyFrameBorders}). Last-row cells get extra
   * {@code padding-bottom} on equation columns so vertical column borders reach the bottom padding edge.
   * @param {Element} mtable
   * @param {string[]} rowlines
   * @param {string[]} columnlines
   * @param {string} frame
   * @param {string} hFrameSpace
   * @param {string} vFrameSpace
   * @param {PlacedCell[]} placed
   * @param {Element[]} rows Each {@code mtr} (same order as {@code listTableRowsAndCells}).
   * @param {boolean} internalLinesVisible Any non-{@code none} {@code rowlines} or {@code columnlines}.
   * @returns {void}
   */
  function applyLineAndFrameStyles(
    mtable,
    rowlines,
    columnlines,
    frame,
    hFrameSpace,
    vFrameSpace,
    placed,
    rows,
    internalLinesVisible
  ) {
    const frameStyle = normalizeEnum(frame, LINESTYLE_VALUES, 'none');
    const borderStyle = frameStyle === 'none' ? 'none' : frameStyle;
    const frameCss =
      frameStyle === 'none'
        ? ''
        : `border: 0.067em ${borderStyle} currentColor; padding: ${vFrameSpace} ${hFrameSpace}; box-sizing: border-box;`;
    const expandedLabeled = mtable.hasAttribute('data-mlabeledtr-expanded');
    const ncolsLabeled = expandedLabeled ? maxColumnCount(rows) : 0;
    const sideLabeled = normalizeMtableSide(mtable.getAttribute('side'));
    const labelColPhysical =
      expandedLabeled && ncolsLabeled >= 2 ? (sideLabeled === 'right' ? ncolsLabeled - 1 : 0) : -1;

    if (frameStyle !== 'none' && expandedLabeled) {
      appendInlineStyle(
        mtable,
        `border: none; padding: ${vFrameSpace} ${hFrameSpace}; box-sizing: border-box;`
      );
      appendEquationOnlyFrameBorders(mtable, placed, rows, borderStyle);
    } else if (frameCss) {
      appendInlineStyle(mtable, frameCss);
    }

    if (internalLinesVisible && frameStyle !== 'none') {
      appendInlineStyle(mtable, 'overflow: visible;');
    }

    if (internalLinesVisible) {
      const n = rows.length;
      for (let i = 0; i < n; i++) {
        const r = rows[i];
        const bits = ['box-sizing: border-box'];
        if (frameStyle !== 'none') {
          bits.push(`margin-left: -${hFrameSpace}`);
          bits.push(`margin-right: -${hFrameSpace}`);
          bits.push(`width: calc(100% + ${hFrameSpace} + ${hFrameSpace})`);
          if (i === 0) bits.push(`margin-top: -${vFrameSpace}`);
          if (i === n - 1) bits.push(`margin-bottom: -${vFrameSpace}`);
        } else {
          bits.push('min-width: 100%');
        }
        appendInlineStyle(r, bits.join('; '));
      }
    }

    for (let i = 1; i < rows.length; i++) {
      const rl = pickListEntry(rowlines, i - 1, 'none');
      if (rl === 'none') continue;
      if (labelColPhysical >= 0) {
        for (const p of placed) {
          if (p.row !== i || p.col === labelColPhysical) continue;
          appendInlineStyle(
            p.mtd,
            `border-top: 0.067em ${rl} currentColor; box-sizing: border-box;`
          );
        }
      } else {
        appendInlineStyle(
          rows[i],
          `border-top: 0.067em ${rl} currentColor; box-sizing: border-box;`
        );
      }
    }

    for (const p of placed) {
      const { mtd, col } = p;
      if (col <= 0) continue;
      const cl = resolveColumnlineForMtdBorderLeft(mtable, col, columnlines, rows);
      if (cl === 'none') continue;
      appendInlineStyle(
        mtd,
        `border-left: 0.067em ${cl} currentColor; box-sizing: border-box;`
      );
    }

    if (internalLinesVisible && frameStyle !== 'none' && rows.length > 0) {
      const lastR = rows.length - 1;
      for (const p of placed) {
        if (p.row === lastR && p.col !== labelColPhysical) {
          appendInlineStyle(p.mtd, `padding-bottom: ${vFrameSpace}; box-sizing: border-box;`);
        }
      }
    }
  }

  /**
   * @param {Element} mtable
   * @returns {{ rowalign: string[], columnalign: string[] }} Non-empty lists; absent attributes become
   *   {@code ['baseline']} and {@code ['center']}.
   */
  function readMtableAlignLists(mtable) {
    let rowalign = parseSpaceList(mtable.getAttribute('rowalign')).map((t) =>
      normalizeEnum(t, ROWALIGN_VALUES, 'baseline')
    );
    if (!rowalign.length) {
      rowalign = ['baseline'];
    }
    let columnalign = parseSpaceList(mtable.getAttribute('columnalign')).map((t) =>
      normalizeEnum(t, COLUMNALIGN_VALUES, 'center')
    );
    if (!columnalign.length) {
      columnalign = ['center'];
    }
    return { rowalign, columnalign };
  }

  /**
   * MathML 4 defaults for {@code mtable}: {@code rowalign} baseline, {@code columnalign} center.
   * The {@code mtable} (or each {@code mtr} when subgrid is unsupported) grid sets
   * {@code justify-items: stretch}. With column subgrid, the outer {@code mtable} uses
   * {@code align-items: first baseline} by default, or {@code stretch} when {@code equalrows} is true
   * so each {@code mtr} fills {@code 1fr} row tracks (columnlines on {@code mtd} span the row).
   * Each {@code mtr} row grid uses {@code align-items: stretch} when internal grid lines are visible
   * so {@code mtd} boxes fill row tracks (continuous column rules). Vertical {@code rowalign} is
   * applied after layout via {@link runLinedMtdVerticalLayout} (margin on the leading {@code mrow}).
   * Each {@code mtd} gets {@code justify-self} / {@code text-align} from {@code columnalign} when lines
   * are off; for {@code rowalign} {@code top}/{@code center}/{@code bottom} without lines, {@code mtd} uses
   * {@code align-self: stretch} with {@code display: flex; flex-direction: column} and {@code justify-content}
   * so math sits at the top/center/bottom inside the row track (grid {@code align-items: first baseline} on
   * {@code mtr} otherwise fights {@code align-self: end} for tall cells). With lines, {@code display: flex}
   * and {@code align-items} map horizontal placement (MathML often ignores {@code text-align} on {@code mtd}).
   * {@code axis} also gets composed {@code padding-top} with row spacing (U+2212 probe or {@code ex} fallback).
   * {@link readMtableAlignLists} supplies {@code ['baseline']} / {@code ['center']} when {@code mtable}
   * omits those attributes.
   *
   * @param {Element} mtd
   * @param {number} rowIndex
   * @param {number} colIndex
   * @param {string[]} mtableRowalign
   * @param {string[]} mtableColumnalign
   * @param {Element | null} mtr
   * @param {boolean} cellMinWidthZero When true, set {@code min-width: 0} so {@code mtd} can shrink inside
   *   {@code minmax(0, 1fr)} tracks ({@code equalcolumns} or {@code columnwidth="fit"}). Omit otherwise so
   *   {@code auto} columns keep an intrinsic minimum width (avoids crushing MathML in narrow tracks).
   * @param {boolean} internalLinesVisible When true, stretch cells for grid lines and column flex; vertical
   *   alignment is finalized by {@link scheduleLinedMtdVerticalLayout}.
   * @param {Element} mtable
   * @returns {void}
   */
  function applyCellAlignments(
    mtd,
    rowIndex,
    colIndex,
    mtableRowalign,
    mtableColumnalign,
    mtr,
    cellMinWidthZero,
    internalLinesVisible,
    mtable
  ) {
    const ra = resolveEffectiveRowalign(mtd, rowIndex, colIndex, mtableRowalign, mtr, mtable);
    const ca = resolveEffectiveColumnalign(mtd, colIndex, mtableColumnalign, mtr, mtable);
    const parts = [];
    if (cellMinWidthZero) {
      parts.push('min-width: 0');
    }
    if (internalLinesVisible) {
      parts.push('box-sizing: border-box');
      parts.push('justify-self: stretch');
      parts.push('align-self: stretch');
      parts.push('display: flex');
      parts.push('flex-direction: column');
      parts.push('width: 100%');
      parts.push('height: 100%');
      parts.push('min-height: 0');
      parts.push(`align-items: ${columnalignToJustifyContent(ca)}`);
    } else {
      parts.push(`justify-self: ${columnalignToJustifySelf(ca)}`);
      if (ra === 'top' || ra === 'bottom' || ra === 'center') {
        parts.push('align-self: stretch');
        parts.push('display: flex');
        parts.push('flex-direction: column');
        parts.push('width: 100%');
        parts.push('height: 100%');
        parts.push('min-height: 0');
        parts.push(`justify-content: ${rowalignToFlexMainJustify(ra)}`);
        parts.push(`align-items: ${columnalignToJustifyContent(ca)}`);
      } else {
        parts.push('align-self: baseline');
      }
    }
    parts.push(`text-align: ${columnalignToTextAlign(ca)}`);
    appendInlineStyle(mtd, `${parts.join('; ')};`);
  }

  /**
   * @param {Element[]} rows
   * @returns {number}
   */
  function maxColumnCount(rows) {
    let n = 0;
    for (const row of rows) {
      let c = 0;
      for (const child of row.children) {
        if (child.namespaceURI === MATHML_NS && child.localName === 'mtd') c += 1;
      }
      if (c > n) n = c;
    }
    return n;
  }

  /**
   * {@code border-left} on an {@code mtd} at physical column {@code physicalCol} draws the line between
   * columns {@code physicalCol - 1} and {@code physicalCol}. When {@code data-mlabeledtr-expanded} is set,
   * {@code columnlines} tokens apply only between equation columns (no rule touching the label column).
   * @param {Element} mtable
   * @param {number} physicalCol
   * @param {string[]} columnlines
   * @param {Element[]} rows
   * @returns {string}
   */
  function resolveColumnlineForMtdBorderLeft(mtable, physicalCol, columnlines, rows) {
    if (physicalCol <= 0) return 'none';
    if (!mtable.hasAttribute('data-mlabeledtr-expanded')) {
      return pickListEntry(columnlines, physicalCol - 1, 'none');
    }
    const n = maxColumnCount(rows);
    if (n < 2) return pickListEntry(columnlines, physicalCol - 1, 'none');
    const side = normalizeMtableSide(mtable.getAttribute('side'));
    const labelCol = side === 'right' ? n - 1 : 0;
    const leftCol = physicalCol - 1;
    const rightCol = physicalCol;
    if (leftCol === labelCol || rightCol === labelCol) {
      return 'none';
    }
    const listIndex = side === 'right' ? physicalCol - 1 : physicalCol - 2;
    return pickListEntry(columnlines, listIndex, 'none');
  }

  /**
   * Draw {@code frame} on the equation block only (perimeter {@code mtd} borders). The label column is
   * skipped so the outline does not wrap the label.
   * @param {Element} mtable
   * @param {PlacedCell[]} placed
   * @param {Element[]} rows
   * @param {string} borderStyle Normalized line style (not {@code none}).
   * @returns {void}
   */
  function appendEquationOnlyFrameBorders(mtable, placed, rows, borderStyle) {
    const n = maxColumnCount(rows);
    if (n < 2) return;
    const side = normalizeMtableSide(mtable.getAttribute('side'));
    const labelCol = side === 'right' ? n - 1 : 0;
    const firstEq = side === 'right' ? 0 : 1;
    const lastEq = side === 'right' ? n - 2 : n - 1;
    const lastR = rows.length - 1;
    const bw = `0.067em ${borderStyle} currentColor`;
    for (const p of placed) {
      if (p.col === labelCol) continue;
      const bits = [];
      if (p.row === 0) bits.push(`border-top: ${bw}`);
      if (p.row === lastR) bits.push(`border-bottom: ${bw}`);
      if (p.col === firstEq) bits.push(`border-left: ${bw}`);
      if (p.col === lastEq) bits.push(`border-right: ${bw}`);
      if (!bits.length) continue;
      bits.unshift('box-sizing: border-box');
      appendInlineStyle(p.mtd, bits.join('; '));
    }
  }

  /**
   * @param {string[]} columnwidthList
   * @param {number} cols
   * @returns {string}
   */
  function buildGridTemplateColumns(columnwidthList, cols) {
    if (cols <= 0) return 'none';
    if (!columnwidthList.length) return `repeat(${cols}, auto)`;
    const out = [];
    for (let i = 0; i < cols; i++) {
      const raw = pickListEntry(columnwidthList, i, 'auto');
      const t = normToken(raw);
      if (t === 'auto') out.push('auto');
      else if (t === 'fit') out.push('minmax(0, 1fr)');
      else out.push(raw);
    }
    return out.join(' ');
  }

  /**
   * @param {number} row1Based
   * @param {number} numRows
   * @returns {number}
   */
  function resolveRowIndex0(row1Based, numRows) {
    if (numRows <= 0) return -1;
    let r = row1Based > 0 ? row1Based - 1 : numRows + row1Based;
    if (r < 0 || r >= numRows) return -1;
    return r;
  }

  /**
   * Vertical center of a DOMRect (CSS pixels).
   * @param {DOMRect} r
   * @returns {number}
   */
  function rectCenterY(r) {
    return r.top + r.height / 2;
  }

  /**
   * Vertical span (top, bottom, mid) of element children of {@code parent}, excluding {@code skip}.
   * @param {Element} parent
   * @param {Element} skip
   * @returns {{ top: number, bottom: number, mid: number } | null}
   */
  function siblingsVerticalSpanExcluding(parent, skip) {
    let uTop = Infinity;
    let uBottom = -Infinity;
    for (const c of parent.children) {
      if (c === skip || c.nodeType !== 1) continue;
      const el = /** @type {Element} */ (c);
      const r = el.getBoundingClientRect();
      uTop = Math.min(uTop, r.top);
      uBottom = Math.max(uBottom, r.bottom);
    }
    if (!Number.isFinite(uTop) || uTop === Infinity) return null;
    return { top: uTop, bottom: uBottom, mid: (uTop + uBottom) / 2 };
  }

  /**
   * Measure the environment line baseline at the {@code mtable}'s position by inserting a zero-sized
   * {@code <mspace>} sibling and reading its bounding-rect top (which equals the line baseline).
   * @param {Element} mtable
   * @returns {number | null}
   */
  function measureEnvironmentBaselineY(mtable) {
    const doc = mtable.ownerDocument;
    const parent = mtable.parentElement;
    if (!doc || !parent) return null;
    const probe = doc.createElementNS(MATHML_NS, 'mspace');
    probe.setAttribute('width', '0');
    probe.setAttribute('height', '0');
    probe.setAttribute('depth', '0');
    parent.insertBefore(probe, mtable.nextSibling);
    forceLayout(probe);
    const baselineY = probe.getBoundingClientRect().top;
    probe.remove();
    if (!Number.isFinite(baselineY)) return null;
    return baselineY;
  }

  /**
   * Measure the baseline Y and full vertical extent of {@code mtd}'s laid-out content. Wraps the
   * existing content in {@code <mrow><mspace/>…children…</mrow>} so the probe shares an explicit
   * MathML inferred-mrow baseline with the content (needed because inserting a probe directly into
   * {@code mtd} as a grid item can position it at the cell top rather than the baseline in some
   * engines, e.g. for {@code <mfrac>} content where baseline is at the fraction bar). Restores the
   * original children before returning.
   * @param {Element} mtd
   * @returns {{ baselineY: number, top: number, bottom: number } | null}
   */
  function measureMtdDimensions(mtd) {
    const doc = mtd.ownerDocument;
    if (!doc) return null;
    const wrapper = doc.createElementNS(MATHML_NS, 'mrow');
    const probe = doc.createElementNS(MATHML_NS, 'mspace');
    probe.setAttribute('width', '0');
    probe.setAttribute('height', '0');
    probe.setAttribute('depth', '0');
    wrapper.appendChild(probe);
    /** @type {Node[]} */
    const moved = [];
    while (mtd.firstChild) {
      const n = mtd.firstChild;
      moved.push(n);
      wrapper.appendChild(n);
    }
    mtd.appendChild(wrapper);
    forceLayout(probe);
    const probeRect = probe.getBoundingClientRect();
    const wrapperRect = wrapper.getBoundingClientRect();
    /** @type {{ baselineY: number, top: number, bottom: number } | null} */
    const result = Number.isFinite(probeRect.top)
      ? { baselineY: probeRect.top, top: wrapperRect.top, bottom: wrapperRect.bottom }
      : null;
    for (const n of moved) {
      mtd.appendChild(n);
    }
    wrapper.remove();
    return result;
  }

  /**
   * Sibling line geometry for aligning an {@code mtable} to its MathML environment. Uses a zero-sized
   * {@code <mspace>} probe to read the line baseline so we are not at the mercy of glyph bounding
   * boxes (e.g. {@code <mo>U+2212</mo>}, whose box may not reach the descender).
   * @param {Element} mtable
   * @returns {{ span: { top: number, bottom: number, mid: number } | null, refBaseline: number | null }}
   */
  function readAlignEnvironmentRefs(mtable) {
    const parent = mtable.parentElement;
    if (!parent) return { span: null, refBaseline: null };
    const span = siblingsVerticalSpanExcluding(parent, mtable);
    const refBaseline = measureEnvironmentBaselineY(mtable);
    return { span, refBaseline };
  }

  /**
   * Run {@code fn} after the table is in the document and layout has produced reliable bounds
   * ({@code queueMicrotask} + double {@code requestAnimationFrame}, then {@link forceLayout}).
   * @param {Element} mtable
   * @param {() => void} fn
   * @returns {void}
   */
  function scheduleDeferredTableLayoutTask(mtable, fn) {
    queueMicrotask(() => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (!mtable.isConnected) return;
          forceLayout(mtable);
          fn();
        });
      });
    });
  }

  /**
   * After layout, adjust {@code mtable@align} when no row index is given (whole table vs siblings).
   * Uses {@link applyAlignShift} which combines {@code transform: translateY} with directional padding
   * so the table actually moves (math layout ignores {@code vertical-align}) while the layout box
   * grows to fit (no HTML {@code td} clipping).
   * @param {Element} mtable
   * @param {string} mode
   * @param {Element[]} rows
   * @returns {void}
   */
  function scheduleWholeMtableAlignAdjustment(mtable, mode, rows) {
    scheduleDeferredTableLayoutTask(mtable, () => {
      const { refBaseline } = readAlignEnvironmentRefs(mtable);
      if (refBaseline == null) return;

      const tableRect = mtable.getBoundingClientRect();
      const m = normalizeEnum(mode, ROWALIGN_VALUES, 'axis');
      const ax = measureMathAxisHeightPxFromMinusU2212(mtable);
      const axisPx = ax != null && ax > 0 ? ax : convertToPx(mtable, AXIS_ROWALIGN_FALLBACK_EX);

      /** @type {number} */
      let dy = 0;
      if (m === 'top') {
        dy = refBaseline - tableRect.top;
      } else if (m === 'bottom') {
        dy = refBaseline - tableRect.bottom;
      } else if (m === 'center' || m === 'baseline') {
        dy = refBaseline - rectCenterY(tableRect);
      } else if (m === 'axis') {
        dy = refBaseline - axisPx - rectCenterY(tableRect);
      } else {
        return;
      }

      if (!Number.isFinite(dy) || Math.abs(dy) < 0.25) return;
      applyAlignShift(mtable, dy);
    });
  }

  /**
   * Apply a vertical shift to {@code mtable} that is robust against MathML layout. Uses
   * {@code transform: translateY} for the visual move (CSS {@code vertical-align} and {@code margin}
   * are ignored by some browsers for math children) and grows the box with padding so the
   * surrounding line / HTML {@code td} accommodates the shift (prevents the painted content from
   * spilling beyond the table's layout box and being clipped/overlapped).
   * @param {Element} mtable
   * @param {number} dy positive = shift down, negative = shift up (CSS px)
   * @returns {void}
   */
  function applyAlignShift(mtable, dy) {
    const padTop = dy < 0 ? -dy : 0;
    const padBottom = dy > 0 ? dy : 0;
    const css = [
      `transform: translateY(${dy}px)`,
      `padding-top: ${padTop}px`,
      `padding-bottom: ${padBottom}px`,
      'box-sizing: content-box',
    ].join('; ');
    appendInlineStyle(mtable, `${css};`);
  }

  /**
   * After layout, adjust {@code mtable@align} when a row number is given: that row's geometry is
   * aligned to the MathML environment (sibling baseline / axis), not to the whole-table box.
   * @param {Element} mtable
   * @param {{ mode: string, row1Based: number | null }} alignSpec
   * @param {Element[]} rows
   * @returns {void}
   */
  function scheduleAlignRowAdjustment(mtable, alignSpec, rows) {
    const { mode, row1Based } = alignSpec;
    if (row1Based == null) return;
    const r0 = resolveRowIndex0(row1Based, rows.length);
    if (r0 < 0) return;

    scheduleDeferredTableLayoutTask(mtable, () => {
      const { refBaseline } = readAlignEnvironmentRefs(mtable);
      if (refBaseline == null) return;

      const rowEl = rows[r0];
      const mtds = Array.from(rowEl.children).filter(
        (n) => n.namespaceURI === MATHML_NS && n.localName === 'mtd'
      );
      if (!mtds.length) return;

      let uTop = Infinity;
      let uBottom = -Infinity;
      /** @type {number | null} */
      let rowBaseline = null;
      for (const mtd of mtds) {
        const dims = measureMtdDimensions(mtd);
        if (!dims) continue;
        uTop = Math.min(uTop, dims.top);
        uBottom = Math.max(uBottom, dims.bottom);
        rowBaseline = rowBaseline == null ? dims.baselineY : Math.max(rowBaseline, dims.baselineY);
      }
      if (
        rowBaseline == null ||
        !Number.isFinite(rowBaseline) ||
        !Number.isFinite(uTop) ||
        !Number.isFinite(uBottom)
      ) {
        return;
      }
      const rowMid = (uTop + uBottom) / 2;
      const ax = measureMathAxisHeightPxFromMinusU2212(mtable);
      const axisPx = ax != null && ax > 0 ? ax : convertToPx(mtable, AXIS_ROWALIGN_FALLBACK_EX);

      const m = normalizeEnum(mode, ROWALIGN_VALUES, 'axis');
      /** @type {number} */
      let dy = 0;
      if (m === 'top') {
        dy = refBaseline - uTop;
      } else if (m === 'bottom') {
        dy = refBaseline - uBottom;
      } else if (m === 'center') {
        dy = refBaseline - rowMid;
      } else if (m === 'baseline') {
        dy = refBaseline - rowBaseline;
      } else if (m === 'axis') {
        // Row's math axis sits axisPx above its typographic baseline; the environment's axis is
        // axisPx above its baseline. The axisPx terms cancel, so the required shift is the same as
        // baseline alignment: bring row_baseline onto env_baseline.
        dy = refBaseline - axisPx - (rowBaseline - axisPx);
      } else {
        return;
      }

      if (!Number.isFinite(dy) || Math.abs(dy) < 0.25) return;
      applyAlignShift(mtable, dy);
    });
  }

  /**
   * MathML 4: if {@code displaystyle} is absent on {@code mtable}, it is false inside the table.
   * @param {Element} mtable
   * @param {boolean} hadDisplaystyleAttr
   * @returns {void}
   */
  function applyDisplaystyleDefault(mtable, hadDisplaystyleAttr) {
    if (!hadDisplaystyleAttr) {
      mtable.setAttribute('displaystyle', 'false');
      return;
    }
    const on = parseBooleanAttr(mtable.getAttribute('displaystyle'), false);
    mtable.setAttribute('displaystyle', on ? 'true' : 'false');
  }

  /** @type {WeakMap<Element, ResizeObserver>} */
  const linedMtableResizeObservers = new WeakMap();

  /**
   * With visible internal lines, {@code mtr}/{@code mtd} stay stretched so column borders span the row;
   * vertical {@code rowalign} is applied by setting {@code margin-top} on each cell’s leading {@code mrow}
   * after layout (baseline/axis share a reference depth from a leading zero {@code mspace}).
   * @param {Element} mtable
   * @param {Element[]} rows
   * @param {string[]} mtableRowalign
   * @returns {void}
   */
  function runLinedMtdVerticalLayout(mtable, rows, mtableRowalign) {
    if (!mtable || !rows.length) return;

    for (let r = 0; r < rows.length; r++) {
      const mtr = rows[r];
      const cells = Array.from(mtr.children).filter(
        (n) => n.namespaceURI === MATHML_NS && n.localName === 'mtd'
      );
      for (const mtd of cells) {
        const mrow = getFirstMrowChild(mtd);
        if (mrow) mrow.style.marginTop = '0';
      }
    }
    forceLayout(mtable);

    for (let r = 0; r < rows.length; r++) {
      const mtr = rows[r];
      const cells = Array.from(mtr.children).filter(
        (n) => n.namespaceURI === MATHML_NS && n.localName === 'mtd'
      );
      if (!cells.length) continue;

      const innerHs = cells.map((mtd) => {
        const cs = getComputedStyle(mtd);
        const pt = parseFloat(cs.paddingTop) || 0;
        const pb = parseFloat(cs.paddingBottom) || 0;
        return Math.max(0, mtd.clientHeight - pt - pb);
      });
      const H = Math.max(...innerHs, 0);

      /** @type {{ mrow: Element; ra: string; h: number; b: number }[]} */
      const items = [];
      let col = 0;
      for (const mtd of cells) {
        const ra = resolveEffectiveRowalign(mtd, r, col, mtableRowalign, mtr, mtable);
        col += 1;
        const mrow = getFirstMrowChild(mtd);
        if (!mrow) continue;

        const cs = getComputedStyle(mtd);
        const borderTop = parseFloat(cs.borderTopWidth) || 0;
        const padTop = parseFloat(cs.paddingTop) || 0;
        const mtdRect = mtd.getBoundingClientRect();
        const contentTopY = mtdRect.top + borderTop + padTop;
        const mrowRect = mrow.getBoundingClientRect();
        const h = mrowRect.height;
        const probe = mrow.firstElementChild;
        let b = 0;
        if (isZeroBaselineProbe(probe)) {
          b = probe.getBoundingClientRect().top - contentTopY;
        } else if (h > 0) {
          b = h * 0.75;
        }
        items.push({ mrow, ra, h, b });
      }

      let refBaseline = 0;
      for (const it of items) {
        if (it.ra === 'baseline' || it.ra === 'axis') {
          refBaseline = Math.max(refBaseline, it.b);
        }
      }

      for (const it of items) {
        const { mrow, ra, h, b } = it;
        let t = 0;
        if (ra === 'top') t = 0;
        else if (ra === 'bottom') t = Math.max(0, H - h);
        else if (ra === 'center') t = Math.max(0, (H - h) / 2);
        else if (ra === 'baseline' || ra === 'axis') t = Math.max(0, refBaseline - b);
        mrow.style.marginTop = `${t}px`;
      }
    }
    forceLayout(mtable);
  }

  /**
   * @param {Element} mtable
   * @param {Element[]} rows
   * @param {string[]} mtableRowalign
   * @returns {void}
   */
  function scheduleLinedMtdVerticalLayout(mtable, rows, mtableRowalign) {
    const prev = linedMtableResizeObservers.get(mtable);
    if (prev) {
      prev.disconnect();
      linedMtableResizeObservers.delete(mtable);
    }
    const run = () => runLinedMtdVerticalLayout(mtable, rows, mtableRowalign);
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => {
        requestAnimationFrame(run);
      });
      ro.observe(mtable);
      linedMtableResizeObservers.set(mtable, ro);
    }
    requestAnimationFrame(() => requestAnimationFrame(run));
  }

  /**
   * Apply MathML 4 table presentation attributes using CSS on {@code mtable}, {@code mtr}, and {@code mtd}.
   * Expands {@code mlabeledtr} to {@code mtr} when required for the CSS grid path or when the UA does not
   * honor {@code mtable@side} on labeled rows (see {@link detectNativeMlabeledtrSideLayout}). Per-gap
   * {@code rowspacing} / {@code columnspacing} use cell margins (grid row-gap/column-gap are uniform).
   * @param {Element} mtable
   * @returns {Element}
   */
  function applyMtablePresentationAttrsWithCss(mtable) {
    if (!mtable || mtable.localName !== 'mtable' || mtable.namespaceURI !== MATHML_NS) {
      return mtable;
    }

    const nativeTableAttrs = detectNativeMtablePresentationAttrs();
    const hasMlabeledtr = Array.from(mtable.children).some(
      (n) => n.namespaceURI === MATHML_NS && n.localName === 'mlabeledtr'
    );
    if (hasMlabeledtr && (!nativeTableAttrs || !detectNativeMlabeledtrSideLayout())) {
      expandMlabeledtrRows(mtable);
    } else {
      mtable.removeAttribute('data-mlabeledtr-expanded');
    }

    if (nativeTableAttrs && mtable.hasAttribute('data-mlabeledtr-expanded')) {
      wrapExpandedMtableForNativeEquationLabelSplit(mtable);
    }

    if (nativeTableAttrs) {
      return mtable;
    }

    const hadDisplaystyleAttr =
      mtable.hasAttribute('displaystyle') && String(mtable.getAttribute('displaystyle')).trim() !== '';

    const { rows, placed } = listTableRowsAndCells(mtable);
    if (!rows.length) {
      applyDisplaystyleDefault(mtable, hadDisplaystyleAttr);
      return mtable;
    }

    const cols = maxColumnCount(rows);
    const mtableRowspacing = parseSpaceList(mtable.getAttribute('rowspacing'));
    const mtableColumnspacing = parseSpaceList(mtable.getAttribute('columnspacing'));
    const defaultRowGap = '1.0ex';
    const defaultColGap = '0.8em';
    const equalrows = parseBooleanAttr(mtable.getAttribute('equalrows'), false);
    const equalcolumns = parseBooleanAttr(mtable.getAttribute('equalcolumns'), false);
    const columnwidthList = parseSpaceList(mtable.getAttribute('columnwidth'));
    const gridCols = equalcolumns
      ? `repeat(${cols}, minmax(0, 1fr))`
      : buildGridTemplateColumns(columnwidthList, cols);
    const gridRows = equalrows
      ? `repeat(${rows.length}, minmax(0, 1fr))`
      : `repeat(${rows.length}, auto)`;

    const { rowalign: mtableRowalign, columnalign: mtableColumnalign } = readMtableAlignLists(mtable);

    const rowlines = parseLineList(mtable.getAttribute('rowlines'), 'none');
    const columnlines = parseLineList(mtable.getAttribute('columnlines'), 'none');
    const internalLinesVisible =
      lineListHasVisible(columnlines) || lineListHasVisible(rowlines);
    // With subgrid, `mtable` row tracks can be taller than content (`equalrows` uses `1fr`). Baseline
    // alignment of `mtr` items leaves the row box short, so `mtd` borders (columnlines) do not span
    // the track — use stretch so each `mtr` fills its row when heights are equalized.
    const mtableOuterAlignItems = equalrows ? 'stretch' : 'first baseline';

    const useSubgrid = supportsColumnSubgrid();
    const gridColsPerMtr =
      !useSubgrid && internalLinesVisible
        ? `repeat(${cols}, minmax(0, 1fr))`
        : gridCols;
    if (useSubgrid) {
      appendInlineStyle(
        mtable,
        `display: inline-grid; vertical-align: baseline; grid-template-columns: ${gridCols}; grid-template-rows: ${gridRows}; row-gap: 0; column-gap: 0; justify-items: stretch; align-items: ${mtableOuterAlignItems};`
      );
      for (let i = 0; i < rows.length; i++) {
        const mtrRowAlignItems = internalLinesVisible ? 'stretch' : 'first baseline';
        appendInlineStyle(
          rows[i],
          `display: grid; grid-column: 1 / -1; grid-row: ${
          i + 1
        }; grid-template-columns: subgrid; grid-template-rows: auto; justify-items: stretch; align-items: ${mtrRowAlignItems};`
        );
      }
    } else {
      appendInlineStyle(
        mtable,
        `display: inline-grid; vertical-align: baseline; grid-template-columns: minmax(0, auto); grid-template-rows: ${gridRows}; row-gap: 0; column-gap: 0;`
      );
      for (let i = 0; i < rows.length; i++) {
        const mtrRowAlignItems = internalLinesVisible ? 'stretch' : 'first baseline';
        appendInlineStyle(
          rows[i],
          `display: grid; grid-template-columns: ${gridColsPerMtr}; grid-column: 1 / -1; grid-row: ${
          i + 1
        }; justify-items: stretch; align-items: ${mtrRowAlignItems};`
        );
      }
    }

    let axisShiftCss = `${convertToPx(mtable, AXIS_ROWALIGN_FALLBACK_EX)}px`;
    if (
      placed.some((p) => {
        const mtr = rows[p.row] ?? null;
        return resolveEffectiveRowalign(p.mtd, p.row, p.col, mtableRowalign, mtr, mtable) === 'axis';
      })
    ) {
      const ax = measureMathAxisHeightPxFromMinusU2212(mtable);
      if (ax != null && ax > 0) axisShiftCss = `${ax}px`;
    }

    for (const p of placed) {
      const mtr = rows[p.row] ?? null;
      const ra = resolveEffectiveRowalign(p.mtd, p.row, p.col, mtableRowalign, mtr, mtable);
      const mt = pickListEntry(mtableRowspacing, Math.max(0, p.row - 1), defaultRowGap);
        const ml = pickListEntry(mtableColumnspacing, Math.max(0, p.col - 1), defaultColGap);
      const spacing = [];
      if (internalLinesVisible) {
        spacing.push('box-sizing: border-box');
      }
      const rowSpaceKey = internalLinesVisible ? 'padding-top' : 'margin-top';
      const colSpaceKey = internalLinesVisible ? 'padding-left' : 'margin-left';
      if (p.row > 0) {
        const top = ra === 'axis' ? `calc(${mt} + ${axisShiftCss})` : mt;
        spacing.push(`${rowSpaceKey}: ${top}`);
      } else if (ra === 'axis') {
        spacing.push(`${rowSpaceKey}: ${axisShiftCss}`);
      }
      if (p.col > 0) spacing.push(`${colSpaceKey}: ${ml}`);
      if (spacing.length) appendInlineStyle(p.mtd, spacing.join('; '));
    }

    const widthAttr = mtable.getAttribute('width');
    if (widthAttr != null && String(widthAttr).trim() !== '') {
      const w = String(widthAttr).trim();
      const wt = normToken(w);
      appendInlineStyle(
        mtable,
        wt === 'auto' ? 'width: auto;' : `width: ${w}; max-width: 100%;`
      );
    }

    if (mtable.hasAttribute('align')) {
      const alignSpec = parseMtableAlign(mtable.getAttribute('align'));
      if (alignSpec.row1Based != null) {
        scheduleAlignRowAdjustment(mtable, alignSpec, rows);
      } else {
        scheduleWholeMtableAlignAdjustment(mtable, alignSpec.mode);
      }
    }

    applyDisplaystyleDefault(mtable, hadDisplaystyleAttr);

    const frame = mtable.getAttribute('frame') ?? 'none';
    const [hFrame, vFrame] = parseFramespacing(mtable.getAttribute('framespacing'));
    applyLineAndFrameStyles(
      mtable,
      rowlines,
      columnlines,
      frame,
      hFrame,
      vFrame,
      placed,
      rows,
      internalLinesVisible
    );

    for (const p of placed) {
      const mtr = rows[p.row] ?? null;
      const colWidthTok = normToken(
        pickListEntry(
          columnwidthList,
          presentationColumnListIndex(p.mtd, p.col, mtable, mtr),
          'auto'
        )
      );
      const cellMinWidthZero =
        equalcolumns || colWidthTok === 'fit' || (!useSubgrid && internalLinesVisible);
      applyCellAlignments(
        p.mtd,
        p.row,
        p.col,
        mtableRowalign,
        mtableColumnalign,
        mtr,
        cellMinWidthZero,
        internalLinesVisible,
        mtable
      );
    }

    if (internalLinesVisible) {
      scheduleLinedMtdVerticalLayout(mtable, rows, mtableRowalign);
    }

    return mtable;
  }

  /**
   * @param {Element} mtable
   * @returns {Element}
   */
  function transformMtable(mtable) {
    const nativeTable = detectNativeMtablePresentationAttrs();
    const hasMlabeledtr = Array.from(mtable.children).some(
      (n) => n.namespaceURI === MATHML_NS && n.localName === 'mlabeledtr'
    );
    const needMlabeledtrDomFix = hasMlabeledtr && !detectNativeMlabeledtrSideLayout();

    if (nativeTable && !needMlabeledtrDomFix) {
      return mtable;
    }
    const c = cloneElementWithShadowRoot(mtable);
    applyMtablePresentationAttrsWithCss(c);
    return c;
  }

  _MathTransforms.add('mtable', transformMtable);

  // @ts-check
  /* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
  /* vim: set ts=4 et sw=4 tw=80: */
  /* See the file ../LICENSE.txt for the LICENSE of this file. */


  /** CSS for the grid container (`.elem-math`) and cells; concatenated into the global polyfill stylesheet. */
  const ELEM_MATH_CSS = `
div.elem-math {
    display: inline-grid;
    grid-auto-flow: row;
    /* Use baseline so plain-digit cells line up with merged-carry cells whose digit sits below the carry. */
    align-items: baseline;
    grid-auto-columns: max-content;
    gap: 0;
}

.elem-math-cell {
    display: inline-block;
    /* IMPORTANT: do not set 'align-self: stretch' on every cell -- that overrides 'align-items: baseline'
       from the grid. Exception: cells that only draw a vertical rule (border-left/right) must stretch to
       the row height so the rule meets rows where neighbors use border-bottom (msline); otherwise the
       rule ends short by the border-bottom width. */
    position: relative;
    overflow: visible;
}

.elem-math-cell.elem-math-vrule-cell {
    align-self: stretch;
    box-sizing: border-box;
}

/* Empty rows added after underlines need explicit height (no content to give them one).
   Their cells' top borders draw the underlines. */
.elem-math-spacer {
    align-self: stretch;
    height: .5ex;
}
/* A spacer row that only draws a line (long division lines with no space after them). */
.elem-math-spacer.elem-math-line-only {
    height: 0;
}
/* A vertical rule continued through a spacer row fills the row, which the underlines' borders make taller. */
.elem-math-spacer.elem-math-vrule-cell {
    height: auto;
}

/* Curved bracket: absolutely positioned child so placement is relative to the cell box, not the grid item. */
.elem-math-cell .curved-line {
    position: absolute;
    top: 0;
    left: 0;
    width: 0.75em;
    border: 0.3ex solid;  /* match border bottom */
    transform: translate(0.48em, -0.15em);
    border-radius: 70%;
    clip-path: inset(0.1em 0 0 0.45em);
    box-sizing: border-box;
    margin-left: -0.85em;
    margin-right: 0.75em;
}

/* .precedes-separator / .separator / .follows-separator: horizontal padding set in JS (expandMStackElement). */

.carry {
    font-size: 60%;
    line-height: 90%;
    width: 1px;
    overflow: visible;
}

/* A digit with a carry beside it (location e, w, or a corner). The carry is positioned against the
   digit, so it takes no width (MathML 4, 3.6.1.1) and can overflow its column. */
.carry-beside {
    position: relative;
    display: inline-block;
}
.carry-beside > .carry {
    position: absolute;
    width: auto;
    line-height: 1;
    white-space: nowrap;
}
.carry-ne, .carry-e, .carry-se { left: 100%; }
.carry-nw, .carry-w, .carry-sw { right: 100%; }
.carry-ne, .carry-nw { bottom: 50%; }
.carry-se, .carry-sw { top: 50%; }
.carry-e, .carry-w { top: 50%; transform: translateY(-50%); }

/* msline leftoverhang / rightoverhang: the line continued past the first or last underlined cell.
   It is in a spacer cell, and bottom: 100% puts it where that cell's border-top is. */
.elem-math-overhang {
    position: absolute;
    bottom: 100%;
    height: 0;
}

.hidden-digit {
    visibility: hidden;
}

.crossout-horiz, .crossout-vert, .crossout-up, .crossout-down{
    position: relative;
    display: inline-block;
}
.crossout-horiz::before {
    content: '';
    border-bottom: .3ex solid currentColor;
    width: 140%;
    position: absolute;
    right: -20%;
    top: 40%;
}

.crossout-vert::before {
    content: '';
    border-left: .3ex solid currentColor;
    height: 100%;
    position: absolute;
    right: 35%;
    top: 0%;
}

.crossout-up::before {
    content: '';
    width: 100%;
    position: absolute;
    right: 0;
    top: 40%;
    border-bottom: .2em solid currentColor;
    transform: skewY(-60deg);
}

.crossout-down::after {
    content: '';
    width: 100%;
    position: absolute;
    right: 0;
    top: 40%;
    border-bottom: .2em solid currentColor;
    transform: skewY(60deg);
}
`;

  /** `msline` / `mslinethickness="thin"` resolved length. */
  const MSLINETHICKNESS_THIN = '.1ex';
  /** Default `mslinethickness="medium"`. */
  const MSLINETHICKNESS_MEDIUM = '.35ex';
  /** `mslinethickness="thick"`. */
  const MSLINETHICKNESS_THICK = '.65ex';

  /** `charspacing="tight"` on `mstack` / `mlongdiv`. */
  const MSTACK_TIGHT = '0em';
  /** `charspacing="medium"` (default). */
  const MSTACK_MEDIUM = '.2em';
  /** `charspacing="loose"`. */
  const MSTACK_LOOSE = '.4em';

  /** `mslinethickness` keywords. Any other value is used as a CSS length. */
  const MSLINETHICKNESS = new Map([
      ['thin', MSLINETHICKNESS_THIN],
      ['medium', MSLINETHICKNESS_MEDIUM],
      ['thick', MSLINETHICKNESS_THICK],
  ]);

  /** `charspacing` keywords. Any other value is used as a CSS length. */
  const CHARSPACING = new Map([
      ['tight', MSTACK_TIGHT],
      ['medium', MSTACK_MEDIUM],
      ['loose', MSTACK_LOOSE],
  ]);

  /** The `longdivstyle` values. */
  const LONGDIV_STYLES = [
      'lefttop', 'stackedrightright', 'mediumstackedrightright', 'shortstackedrightright', 'righttop',
      'left/\\right', 'left)(right', ':right=right', 'stackedleftleft', 'stackedleftlinetop',
  ];

  const NON_BREAKING_SPACE = '\u00A0';
  /** Hair space (U+200A); placeholder in padded / empty cells so columns and borders lay out consistently. */
  const NO_SPACE = '\u200A';

  /**
   * A CSS border value for a line, for example `.35ex solid black`.
   * @param {string} thickness
   * @param {string} color
   * @returns {string}
   */
  function line(thickness, color) {
      return `${thickness} solid ${color}`;
  }

  /**
   * CSS for one border of a cell, for example `border-left: .35ex solid black;`.
   * @param {'top' | 'right' | 'bottom' | 'left'} side
   * @param {string} thickness
   * @param {string} color
   * @returns {string}
   */
  function border(side, thickness, color) {
      return `border-${side}: ${line(thickness, color)};`;
  }

  /**
   * Inherited MathML attributes gathered from ancestor `mstyle` and `math` (first wins per name).
   */
  class MathMLAttrs {
      /**
       * @param {Element} el - Starting node (`mstack`, `mlongdiv`, or `mstyle` when merging).
       * @param {Record<string, string>} [previousAttrs] - Copy-on-write base when `el` is `mstyle`.
       */
      constructor(el, previousAttrs) {
          this.attrs = {};
          if (!previousAttrs) {
              while (el && el.localName !== 'math') {
                  if (el.localName === 'mstyle') {
                      this.addAttrs(el);
                  }
                  el = el.parentElement;
              }
              if (el && el.localName === 'math') {
                  this.addAttrs(el);
              }
          } else {
              this.attrs = Object.assign({}, previousAttrs);
              if (el.localName === 'mstyle') {
                  for (const attr of el.attributes) {
                      this.attrs[attr.name] = attr.value;
                  }
              }
          }
      }

      /**
       * Records attributes from `el` only for names not already in `this.attrs`.
       * @param {Element} el
       */
      addAttrs(el) {
          for (const attr of el.attributes) {
              if (!Object.hasOwn(this.attrs, attr.name)) {
                  this.attrs[attr.name] = attr.value;
              }
          }
      }

      /**
       * The value of `name` on `el`, else the inherited value, else `defaultVal`.
       * An inherited empty value counts as unset.
       * @param {Element} el
       * @param {string} name
       * @param {string} defaultVal
       * @returns {string}
       */
      getAttr(el, name, defaultVal) {
          if (el.hasAttribute(name)) {
              return el.getAttribute(name);
          }
          return this.attrs[name] || defaultVal;
      }
  }

  /**
   * Part of an `msline` that continues past the first or last cell it underlines.
   * @typedef {Object} Overhang
   * @property {'left' | 'right'} side
   * @property {string} length - CSS length (`leftoverhang` / `rightoverhang`).
   * @property {string} thickness - CSS border width.
   * @property {string} color
   */

  /**
   * The overhangs of an `msline`: one for each side whose length isn't zero.
   * @param {string} left - `leftoverhang`.
   * @param {string} right - `rightoverhang`.
   * @param {string} thickness
   * @param {string} color
   * @returns {Overhang[]}
   */
  function overhangs(left, right, thickness, color) {
      /** @type {Overhang[]} */
      const result = [];
      if (parseFloat(left)) result.push({ side: 'left', length: left, thickness, color });
      if (parseFloat(right)) result.push({ side: 'right', length: right, thickness, color });
      return result;
  }

  /** Metadata for one `mscarry` merged into a digit cell. */
  class Carry {
      /**
       * @param {string} location - `mscarry` `location` (e.g. `n`, `nw`, `s`).
       * @param {string} crossout - `crossout` token(s).
       * @param {number} scriptsizemultiplier - Size of the carry relative to the digits (e.g. 0.6).
       */
      constructor(location, crossout, scriptsizemultiplier) {
          this.location = location;
          this.crossout = crossout;
          this.scriptsizemultiplier = scriptsizemultiplier;
      }
  }

  /**
   * One column cell in the internal grid (digit, padding, carry wrapper, etc.).
   */
  class TableCell {
      /**
       * @param {string | Element} value - Digit string, or element for `mscarry`.
       * @param {string} [style=''] - Extra inline CSS for the rendered cell.
       * @param {Carry} [carry] - If set, `value` must be an `Element`.
       */
      constructor(value, style, carry) {
          if (carry) {
              if (typeof value !== 'object') {
                  throw new Error("Elementary math mscarry isn't an 'object'");
              }
              this.data = document.createElement((carry.location === 'n' || carry.location === 's') ? 'div' : 'span');
              // Copy so the source mscarry stays in the light DOM for MathCAT.
              this.data.appendChild(isTokenLike(value) ? value.cloneNode(true) : mathCellContent(value));
              this.data.className = 'carry';
              this.data.style.fontSize = `${Math.round(100 * carry.scriptsizemultiplier)}%`;
              // The carry is drawn inside the cell of the digit it goes with, so it is marked on its own.
              setSourceId(this.data, value.id);
          } else if (typeof value === 'object') {
              this.data = value;      // MathML that isn't a token (see mathCellContent)
          } else {
              // `<none/>` in `msrow` yields `''`; empty text collapses line height and breaks row `border-bottom` alignment.
              this.data = document.createTextNode(value === '' ? NO_SPACE : value);
          }
          /** @type {Carry | undefined} */
          this.carry = carry;
          this.style = style || '';
          /** CSS for a vertical rule on the cell's left or right side. Kept apart from `style` so spacer rows can repeat it. */
          this.verticalRule = '';
          /**
           * A line under the cell, as a CSS border value ('' for none). It is drawn by the spacer row
           * after the cell's row (see {@link ElemMath#expandMStackElement}).
           */
          this.underline = '';
          /** Class names for the rendered cell (for example `separator`). */
          this.classes = new Set();
          /** Draw the curved bracket of `longdivstyle="lefttop"` in this cell. */
          this.curvedLine = false;
          /**
           * Set for a cell that draws a run of characters across the rest of its row without
           * setting those columns' widths (see {@link trailingCell}).
           * @type {TableCell[] | null}
           */
          this.inlineCells = null;
          /** @type {Overhang[]} Parts of an msline that stick out past this cell. */
          this.overhangs = [];
          /** `id` of the MathML element this cell draws ('' if none). See {@link setSourceId}. */
          this.sourceId = '';
          /** Which character of that element the cell draws (1 is the first), or 0 for all of it. */
          this.sourceOffset = 0;
      }

      /**
       * Records `el` as the MathML element that this cell draws.
       * @param {Element} el
       * @param {number} [offset=0] - The character of `el` that the cell draws (1 is the first), or 0 for all of it.
       * @returns {TableCell} this cell
       */
      drawing(el, offset = 0) {
          this.sourceId = el.id;
          this.sourceOffset = offset;
          return this;
      }

      /**
       * Draws a vertical rule (part of a long division bracket) on one side of the cell.
       * @param {'left' | 'right'} side
       * @param {string} color
       */
      addVerticalRule(side, color) {
          this.verticalRule += border(side, MSLINETHICKNESS_MEDIUM, color);
      }
  }

  /**
   * Marks a drawn element with the `id` of the MathML element it draws, as `data-source-id`, and,
   * when it draws one character of that element (a digit of a number), which one as `data-nav-offset`
   * (1 is the first). The drawing is in a shadow root and numbers are split into cells, so a page that
   * wants to show where a MathML element is (for example, to highlight it while navigating, which
   * MathCAT reports as an id and an offset) can't use the `id` itself: it looks for the elements whose
   * `data-source-id` is that `id` (or a descendant's `id`) and, for an offset, whose `data-nav-offset` matches.
   * @param {HTMLElement} el
   * @param {string} id - Nothing is set if this is ''.
   * @param {number} [offset=0] - Not set if this is 0.
   */
  function setSourceId(el, id, offset = 0) {
      if (id) {
          el.dataset.sourceId = id;
          if (offset > 0) {
              el.dataset.navOffset = String(offset);
          }
      }
  }

  /**
   * `n` empty cells, for padding a row.
   * @param {number} n
   * @returns {TableCell[]}
   */
  function emptyCells(n) {
      return Array.from({ length: n }, () => new TableCell(NO_SPACE));
  }

  /**
   * One row of {@link TableCell}s after `msgroup` / `position` shifts are applied.
   */
  class TableRow {
      /**
       * @param {TableCell[]} cells - Cells left to right.
       * @param {number} [nRight=0] - Cells right of the row's alignment point (see {@link ElemMath#alignmentNRight}).
       * @param {number} [shift=0] - `msgroup`/`position` shift in columns. Positive pads on the right, so the
       *   row moves left; negative pads on the left and moves the alignment point with it, so the row moves right.
       */
      constructor(cells, nRight = 0, shift = 0) {
          if (shift > 0) {
              cells = this.padOnRight(cells, shift);
          } else if (shift < 0) {
              cells = this.padOnLeft(cells, -shift);
              nRight -= shift;
          }
          this.data = cells;
          this.nRight = nRight;
          this.shift = shift;
          /** A line under every cell of the row, as a CSS border value ('' for none). See {@link TableCell#underline}. */
          this.underline = '';
          /** Insert a spacer grid row after this one (e.g. after `msline` underline). */
          this.addSpacingAfterRow = false;
          /** @type {Overhang[]} Overhangs of a full-width underline; drawn at the row's first and last cells. */
          this.overhangs = [];
          /**
           * A full-width `msline` under this row, drawn by {@link ElemMath#drawStackUnderlines} once the
           * stack's columns are known.
           * @type {{thickness: string, color: string, overhangs: Overhang[]} | null}
           */
          this.stackUnderline = null;
      }

      /**
       * Records a full-width `msline` (no `length`) under this row. It spans the stack's columns, which
       * for an `mlongdiv` are only the dividend's, not the divisor's or the bracket's; those are added
       * later, so the line is drawn by {@link ElemMath#drawStackUnderlines} before then.
       * @param {string} thickness - CSS border width.
       * @param {string} color
       * @param {Overhang[]} lineOverhangs
       */
      addStackUnderline(thickness, color, lineOverhangs) {
          this.stackUnderline = { thickness, color, overhangs: lineOverhangs };
          this.addSpacingAfterRow = true;
      }

      /**
       * A line under every cell of this row.
       * @param {string} lineUnderThickness - CSS border width (e.g. `.35ex`).
       * @param {string} color - `mathcolor` / resolved color.
       * @param {Overhang[]} [lineOverhangs]
       */
      addUnderline(lineUnderThickness, color, lineOverhangs = []) {
          this.underline = line(lineUnderThickness, color);
          this.overhangs.push(...lineOverhangs);
          this.addSpacingAfterRow = true;
      }

      /**
       * Underline a run of cells (finite `msline length`).
       * The run ends `shift` cells left of the row's alignment point (a negative `shift` ends it right of the point).
       * The row is padded if the run goes past either end of it.
       * @param {number} shift - Column index offset (`msline` / `position`).
       * @param {number} length - Number of cells to underline.
       * @param {string} thickness - CSS border width.
       * @param {string} color - Border color.
       * @param {Overhang[]} [lineOverhangs]
       */
      addUnderlineToCells(shift, length, thickness, color, lineOverhangs = []) {
          const nLeftOfAlignPt = this.data.length - this.nRight;
          let right = nLeftOfAlignPt - shift;
          if (right < length) {
              this.data = this.padOnLeft(this.data, length - right);
              right = length;
          }
          if (right > this.data.length) {
              const nExtra = right - this.data.length;
              this.data = this.padOnRight(this.data, nExtra);
              this.nRight += nExtra;
          }

          for (let i = right - length; i < right; i++) {
              this.data[i].underline = line(thickness, color);
          }
          for (const overhang of lineOverhangs) {
              this.data[overhang.side === 'left' ? right - length : right - 1].overhangs.push(overhang);
          }
          this.addSpacingAfterRow = true;
      }

      /**
       * @param {TableCell[]} arr
       * @param {number} amount
       * @returns {TableCell[]}
       */
      padOnLeft(arr, amount) {
          return emptyCells(amount).concat(arr);
      }

      /**
       * @param {TableCell[]} arr
       * @param {number} amount
       * @returns {TableCell[]}
       */
      padOnRight(arr, amount) {
          return arr.concat(emptyCells(amount));
      }
  }


  /**
   * One cell that draws `cells` in a row, for what follows the dividend on the first line of the
   * one-line long division styles (`left/\right`, `left)(right`, `:right=right`). The cell spans
   * the rest of the grid row, including a flexible column at the end, and CSS grid gives the width
   * of an item that crosses a flexible column only to that column. So the columns under it are
   * sized by the rows below (a comma there stays narrow), and the flexible column grows only
   * when the run is wider than those columns.
   * @param {TableCell[]} cells
   * @returns {TableCell}
   */
  function trailingCell(cells) {
      const cell = new TableCell(cells.map(c => c.data.textContent).join(''));
      cell.inlineCells = cells;
      return cell;
  }

  /** CSS class for each `crossout` value. */
  const CROSSOUT_CLASSES = new Map([
      ['updiagonalstrike', 'crossout-up'],
      ['downdiagonalstrike', 'crossout-down'],
      ['verticalstrike', 'crossout-vert'],
      ['horizontalstrike', 'crossout-horiz'],
  ]);

  /** The `location` values for a carry beside its digit rather than above (`n`) or below (`s`) it. */
  const CARRY_BESIDE_LOCATIONS = new Set(['ne', 'e', 'se', 'sw', 'w', 'nw']);

  /**
   * Wraps `cell`'s content in a span for each value in `crossouts`.
   * @param {TableCell} cell
   * @param {string} crossouts - Space-separated `crossout` values.
   */
  function addCrossouts(cell, crossouts) {
      for (const crossout of crossouts.split(/\s+/)) {
          if (crossout === 'none' || crossout === '') {
              continue;
          }
          let className = CROSSOUT_CLASSES.get(crossout);
          if (!className) {
              console.warn(`Unknown mscarry crossout value '${crossout}'`);
              className = 'crossout-up';
          }
          const span = document.createElement('span');
          span.className = className;
          span.appendChild(cell.data);
          cell.data = span;
      }
  }

  /**
   * Whether `el` is drawn as text in a cell: a token, or an element (such as an `mscarry` or `mrow`)
   * around a single token. Anything else (`msup`, `mfrac`, ...) is drawn as MathML.
   * A wrapper with a `style` is drawn as MathML too: another polyfill may have drawn something with it
   * (the menclose polyfill turns `<menclose notation="bottom">` into an `mrow` with the line as a
   * background image), and MathML is only laid out as math inside a `math` element.
   * @param {Element} el
   * @returns {boolean}
   */
  function isTokenLike(el) {
      return el.childElementCount === 0 ||
             (el.childElementCount === 1 && ['mscarry', 'mrow', 'mstyle'].includes(el.localName) &&
              !el.hasAttribute('style') && isTokenLike(el.children[0]));
  }

  /**
   * A copy of `el` in its own `math` element. The grid is HTML, and MathML is only laid out as math
   * inside a `math` element.
   * @param {Element} el
   * @returns {Element}
   */
  function mathCellContent(el) {
      const math = document.createElementNS(MATHML_NS, 'math');
      math.appendChild(cloneElementWithShadowRoot(el));
      return math;
  }

  /**
   * Puts the carry from `carryCell` (the cell above, from an `mscarries` row) into `cell` next to its digit.
   * An empty cell gets a hidden 0 so the carry has a digit to sit beside.
   * @param {TableCell} cell
   * @param {TableCell} carryCell
   */
  function mergeCarry(cell, carryCell) {
      let data = cell.data;
      if (data.textContent === NO_SPACE) {
          const span = document.createElement('span');
          span.appendChild(data);
          data.textContent = '0';
          span.className = 'hidden-digit';
          data = span;
      }
      if (cell.sourceId) {
          // The cell now also holds the carry, so mark just the digit as drawing the cell's MathML.
          const digit = document.createElement('span');
          digit.appendChild(data);
          setSourceId(digit, cell.sourceId, cell.sourceOffset);
          cell.sourceId = '';
          cell.sourceOffset = 0;
          data = digit;
      }
      const location = carryCell.carry.location;
      const merged = document.createElement('span');
      if (!cell.carry) {
          // An inline-table's baseline is its first line (the digit, above an 's' carry); an
          // inline-block's is its last (the digit, below an 'n' carry). A carry merged into another
          // carry (two mscarries in a row) stays inline, so the two still stack.
          merged.style.display = location === 's' ? 'inline-table' : 'inline-block';
      }
      merged.appendChild(data);
      const carry = /** @type {HTMLElement} */ (carryCell.data);
      if (location === 'n') {
          merged.prepend(carry);      // a div, so it is on its own line above the digit
      } else if (location === 's') {
          merged.appendChild(carry);  // a div, below the digit
      } else if (CARRY_BESIDE_LOCATIONS.has(location)) {
          // Positioned by CSS. Putting the carry in the line next to the digit doesn't work: the carry
          // is a MathML element, and outside a math element Chrome lays it out as a block.
          merged.className = 'carry-beside';
          carry.classList.add(`carry-${location}`);
          merged.appendChild(carry);
      } else {
          console.warn(`Unknown mscarry location '${location}'`);
      }
      cell.data = merged;
  }

  /**
   * Expands one `mstack` or `mlongdiv` into a grid DOM. Methods take and return {@link TableRow} arrays; only the grid
   * row of each row is kept on the instance (`gridRows`, for {@link alignStack}).
   */
  class ElemMath {
      /**
       * @param {Element} mstackOrLongDiv - `mstack` or `mlongdiv` element.
       */
      constructor(mstackOrLongDiv) {
          this.stack = mstackOrLongDiv;
          this.attrs = new MathMLAttrs(mstackOrLongDiv);

          this.stackAlign = this.getKeyword(mstackOrLongDiv, 'stackalign', 'decimalpoint');
          if (!['left', 'center', 'right', 'decimalpoint'].includes(this.stackAlign)) {
              console.warn(`Unknown mstack stackalign attr value: "${this.stackAlign}"; using "decimalpoint"`);
              this.stackAlign = 'decimalpoint';
          }
          this.charAlign = this.getKeyword(mstackOrLongDiv, 'charalign', 'right');
          if (!['left', 'center', 'right'].includes(this.charAlign)) {
              console.warn(`Unknown mstack charalign attr value: "${this.charAlign}"; using "right"`);
              this.charAlign = 'right';
          }
          /** The `charspacing` value, or '' if none is given (see {@link ElemMath#charSpacing}). */
          this.charSpacingAttr = this.getKeyword(mstackOrLongDiv, 'charspacing', '');
          /** Set when a carry with content is at a corner of its digit (ne, se, sw, nw). */
          this.hasCornerCarry = false;

          this.longdivstyle = '';
          if (mstackOrLongDiv.localName === 'mlongdiv') {
              this.longdivstyle = this.getKeyword(mstackOrLongDiv, 'longdivstyle', 'lefttop');
              if (!LONGDIV_STYLES.includes(this.longdivstyle)) {
                  console.warn(`Unknown mlongdiv longdivstyle attr value: "${this.longdivstyle}"; using "lefttop"`);
                  this.longdivstyle = 'lefttop';
              }
          }

          /**
           * Decimal points and digit-group separators: ".", ",", and the stack's decimal character.
           * They are laid out alike: no padding, and centered in their column.
           */
          this.separators = new Set(['.', ',', this.decimalCharacter(mstackOrLongDiv)]);

          /** The grid row of each row of the stack, set by {@link ElemMath#expandMStackElement}. @type {number[]} */
          this.gridRows = [];
      }

      /**
       * The decimal point character for `el`: MathML 4's `decimalcharacter`, else MathML 3's
       * `decimalpoint`, else ".". Both are inherited from `mstyle` and `math`.
       * @param {Element} el
       * @returns {string}
       */
      decimalCharacter(el) {
          return this.getAttr(el, 'decimalcharacter', '') || this.getAttr(el, 'decimalpoint', '.');
      }

      /**
       * The cells for an `mn`, one per character, and how many of them are at or right of its decimal point.
       * @param {Element} mn
       * @returns {[TableCell[], number]}
       */
      numberCells(mn) {
          const chars = Array.from(mn.textContent.trim());
          const iDecimalPt = chars.indexOf(this.decimalCharacter(mn));
          return [chars.map((c, i) => new TableCell(c).drawing(mn, i + 1)), iDecimalPt < 0 ? 0 : chars.length - iDecimalPt];
      }

      /**
       * @param {Element} el
       * @param {string} name
       * @param {string} defaultVal
       * @returns {string}
       */
      getAttr(el, name, defaultVal) {
          return this.attrs.getAttr(el, name, defaultVal);
      }

      /**
       * The space between columns, as a CSS length. Without a `charspacing`, it is `medium`, or `loose`
       * when a carry is at a corner of its digit: carries take no width, so with less room a corner
       * carry runs into the next digit.
       * @returns {string}
       */
      charSpacing() {
          const value = this.charSpacingAttr || (this.hasCornerCarry ? 'loose' : 'medium');
          return CHARSPACING.get(value) ?? value;
      }

      /**
       * {@link ElemMath#getAttr} for an attribute whose values are keywords, which MathML 4 compares
       * ASCII case-insensitively (2.1.5.1), so they are trimmed and lowercased.
       * @param {Element} el
       * @param {string} name
       * @param {string} defaultVal
       * @returns {string}
       */
      getKeyword(el, name, defaultVal) {
          return this.getAttr(el, name, defaultVal).trim().replace(/[A-Z]/g, c => c.toLowerCase());
      }

      /**
       * The number of a row's cells that are right of its alignment point (`TableRow.nRight`).
       * Every `stackalign` value is handled as an alignment point inside each row, and
       * {@link ElemMath#processShifts} lines those points up:
       * - `decimalpoint`: the decimal point (or the implied one right of the first number) -- `nRightOfDecimalPt`
       * - `right`: right of the last cell
       * - `left`: left of the first cell
       * - `center`: right of the middle cell (for an even count, the cell right of the middle)
       * @param {number} nCells - Cells in the row before any `position`/`shift` padding.
       * @param {number} nRightOfDecimalPt - Cells from the decimal point (inclusive) to the end of the row.
       * @returns {number}
       */
      alignmentNRight(nCells, nRightOfDecimalPt) {
          switch (this.stackAlign) {
              case 'right':
                  return 0;
              case 'left':
                  return nCells;
              case 'center':
                  return nCells === 0 ? 0 : nCells - (Math.floor(nCells / 2) + 1);
              default:
                  return nRightOfDecimalPt;
          }
      }

      /**
       * A row with one empty cell, used where a layout needs a row that the MathML doesn't have.
       * @returns {TableRow}
       */
      emptyRow() {
          return new TableRow([new TableCell(NO_SPACE)], this.alignmentNRight(1, 0), 0);
      }

      /**
       * Appends `newRow`, or merges it into the previous row when that row is `mscarries`.
       * @param {TableRow[]} rows
       * @param {TableRow} newRow
       * @returns {void}
       */
      add(rows, newRow) {
          const previousRow = rows[rows.length - 1];

          // A carries row followed by an msline annotates the line, not the row after it: it is
          // drawn as a row of its own above the line instead of being merged into the next row.
          if (rows.length === 0 || previousRow.addSpacingAfterRow ||
              !previousRow.data.some(cell => cell.carry)) {
              rows.push(newRow);
              return;
          }

          if (this.stackAlign === 'left' || this.stackAlign === 'center') {
              // For "decimalpoint" and "right", the last carry is just left of the alignment point of the row below.
              // For "left" and "center", that point isn't at the right end of the row, so move the carries' point
              // so that their right end lines up with the row's right end. As for the other values, that is the
              // end of the row before its own `position` moved it.
              const nShiftedRight = newRow.shift < 0 ? -newRow.shift : 0;
              previousRow.nRight += newRow.nRight - nShiftedRight;
          }

          const extraToAddOnLeft = (newRow.data.length - newRow.nRight) - (previousRow.data.length - previousRow.nRight);
          if (extraToAddOnLeft !== 0) {
              if (extraToAddOnLeft < 0) {
                  newRow.data = newRow.padOnLeft(newRow.data, -extraToAddOnLeft);
              } else {
                  previousRow.data = previousRow.padOnLeft(previousRow.data, extraToAddOnLeft);
              }
          }

          const extraToAddOnRight = newRow.nRight - previousRow.nRight;
          if (extraToAddOnRight !== 0) {
              if (extraToAddOnRight < 0) {
                  newRow.data = newRow.padOnRight(newRow.data, -extraToAddOnRight);
                  newRow.nRight = previousRow.nRight;
              } else {
                  previousRow.data = previousRow.padOnRight(previousRow.data, extraToAddOnRight);
                  previousRow.nRight += extraToAddOnRight;
                  newRow.nRight = previousRow.nRight;
              }
          }

          for (let i=0; i < newRow.data.length; i++) {
              const prevCell = previousRow.data[i];
              const cell = newRow.data[i];
              if (prevCell.carry) {
                  addCrossouts(cell, prevCell.carry.crossout);
                  mergeCarry(cell, prevCell);
              }
          }
          rows[rows.length - 1] = newRow;
      }

      /**
       * Flattens `msrow` / `mstyle` row content into cells.
       * `nRight` counts cells from the alignment point through the end of the row.
       * That point is the first decimal point. Sibling `mn`s before it are integer digits
       * (a number split into one `mn` per digit stays left of the point). With no decimal
       * point, only content after the number — a trailing operator, for example — is on the right.
       * @param {Element} msrow
       * @returns {[TableCell[], number]} Cells and `nRight` when `stackalign === 'decimalpoint'`.
       */
      processMsrow(msrow) {
          let foundNumber = false;
          // After this, every later cell is at or to the right of the alignment point.
          let pastAlignPoint = false;
          let nDigitsRightOfDecimalPt = 0;
          /** @type {TableCell[]} */
          let cells = [];
          for (let i=0; i<msrow.children.length; i++) {
              const child = msrow.children[i];
              if (child.localName === 'mn') {
                  const [numberCells, nAtOrRightOfDecimalPt] = this.numberCells(child);
                  cells = cells.concat(numberCells);
                  if (pastAlignPoint) {
                      nDigitsRightOfDecimalPt += numberCells.length;
                  } else if (nAtOrRightOfDecimalPt > 0) {
                      nDigitsRightOfDecimalPt += nAtOrRightOfDecimalPt;
                      pastAlignPoint = true;
                  }
                  foundNumber = true;
              } else {
                  // everything should be in one column.
                  let text = child.textContent.trim();
                  if (text === '-') {
                      text = '\u2212';  // use proper minus sign
                  }
                  cells.push( new TableCell(isTokenLike(child) ? text : mathCellContent(child)).drawing(child) );
                  // A decimal token, or anything after the number (such as "+"), starts the right side.
                  // Leading operators and `<none/>` stay to the left.
                  if (pastAlignPoint || foundNumber || text === this.decimalCharacter(child)) {
                      nDigitsRightOfDecimalPt += 1;
                      pastAlignPoint = true;
                  }
              }
          }
          return [cells, this.alignmentNRight(cells.length, nDigitsRightOfDecimalPt)];
      }

      /**
       * @param {Element} row - `mscarries` element.
       * @param {string} location - Default `mscarry` `location`.
       * @param {string} crossout - Default `mscarry` `crossout`.
       * @param {number} scriptsizemultiplier - Size of the carries relative to the digits (e.g. 0.6).
       * @returns {TableCell[]}
       */
      processMscarries(row, location, crossout, scriptsizemultiplier) {
          const cells = [];
          let child = row.children[0];
          while (child) {
              const nextChild = child.nextElementSibling;
              let cellLocation = location;
              let cellCrossout = crossout;
              if (child.localName === 'mscarry') {
                  // An mscarry's own location and crossout override the ones it inherits from its
                  // mscarries (which already include any from an mstyle).
                  if (child.hasAttribute('location')) {
                      cellLocation = this.getKeyword(child, 'location', location);
                  }
                  if (child.hasAttribute('crossout')) {
                      cellCrossout = this.getKeyword(child, 'crossout', crossout);
                  }
              }
              if (['ne', 'se', 'sw', 'nw'].includes(cellLocation) && child.textContent.trim() !== '') {
                  this.hasCornerCarry = true;
              }
              cells.push( new TableCell(child, '', new Carry(cellLocation, cellCrossout, scriptsizemultiplier)) );
              child = nextChild;
          }
          return cells;
      }

      /**
       * Adds the rows for `node`'s children to `rows`, starting at `firstChild`. Each child is
       * shifted `rowShift` more columns than the one before it (an `msgroup`'s `shift`).
       * @param {Element} node - `mstack`, `mlongdiv`, or `msgroup`.
       * @param {TableRow[]} rows - Changed in place.
       * @param {number} position - Base column offset from ancestor `msgroup`s.
       * @param {number} [rowShift=0] - Per-`msgroup` `shift`.
       * @param {number} [firstChild=0] - Index of the first child to process.
       */
      processChildren(node, rows, position, rowShift, firstChild = 0) {
          rowShift = rowShift || 0;     // also turns NaN from a bad shift attribute into 0

          for (let i = firstChild; i < node.children.length; i++) {
              this.processChild(node.children[i], rows, position);
              position += rowShift;
          }
      }

      /**
       * Adds the rows for `child` to `rows`.
       * @param {Element} child
       * @param {TableRow[]} rows - Changed in place.
       * @param {number} position
       */
      processChild(child, rows, position) {
          // A `position` (or msline `length`) that isn't a number counts as 0.
          const shift = position + (parseInt(this.getAttr(child, 'position', '0')) || 0);
          switch (child.localName) {
              case 'mn': {
                  const [cells, nAtOrRightOfDecimalPt] = this.numberCells(child);
                  this.add(rows, new TableRow(cells, this.alignmentNRight(cells.length, nAtOrRightOfDecimalPt), shift) );
                  break;
              }

              case 'msgroup':
                  this.processChildren(child, rows, shift, parseInt(this.getAttr(child, 'shift', '0')));
                  break;

              case 'msline': {
                  const length = parseInt(this.getAttr(child, 'length', '0')) || 0;
                  const thicknessAttr = this.getKeyword(child, 'mslinethickness', 'medium');
                  const thickness = MSLINETHICKNESS.get(thicknessAttr) ?? thicknessAttr;

                  if (rows.length === 0) {
                      this.add(rows, new TableRow([]) );
                  }
                  const previousRow = rows[rows.length-1];
                  // currentColor is the stack's color, which includes CSS and a mathcolor on the math.
                  const mathcolor = this.getAttr(child, 'mathcolor', 'currentColor');
                  const lineOverhangs = overhangs(this.getAttr(child, 'leftoverhang', '0').trim(),
                                                  this.getAttr(child, 'rightoverhang', '0').trim(), thickness, mathcolor);
                  if (length === 0) {
                      previousRow.addStackUnderline(thickness, mathcolor, lineOverhangs);
                  } else {
                      // The line is placed as if it were a number with `length` digits, so it has
                      // the same alignment point a row of `length` cells would have.
                      previousRow.addUnderlineToCells(shift - this.alignmentNRight(length, 0), length, thickness, mathcolor, lineOverhangs);
                  }
                  break;
              }

              case 'mscarries': {
                  const location = this.getKeyword(child, 'location', 'n');
                  const crossout = this.getKeyword(child, 'crossout', 'none');
                  const scriptsizemultiplier = parseFloat(this.getAttr(child, 'scriptsizemultiplier', '0.6'));
                  this.add(rows, new TableRow(this.processMscarries(child, location, crossout, scriptsizemultiplier), 0, shift));
                  break;
              }

              case 'mstyle': {
                  const oldAttrs = this.attrs;
                  this.attrs = new MathMLAttrs(child, oldAttrs.attrs);
                  if (child.children.length === 1 && child.children[0].localName === 'msline') {
                      // The schema doesn't allow mstyle around msline, but it is the natural way to
                      // change an msline's mathcolor, so it is supported.
                      this.processChild(child.children[0], rows, shift);
                  } else {
                      const [cells, nRight] = this.processMsrow(child);
                      this.add(rows, new TableRow(cells, nRight, shift));
                  }
                  // The mstyle's attributes apply only inside it, not to the rows after it.
                  this.attrs = oldAttrs;
                  break;
              }

              default: {
                  let cells;
                  let nRight;
                  if (child.localName === 'msrow') {
                      [cells, nRight] = this.processMsrow(child);
                  } else {
                      cells = [new TableCell(isTokenLike(child) ? child.textContent.trim() : mathCellContent(child)).drawing(child)];
                      nRight = this.alignmentNRight(1, 0);
                  }
                  this.add(rows, new TableRow(cells, nRight, shift));
                  break;
              }
          }
      }

      /**
       * Pads every row to a common width so that the rows' alignment points line up.
       * Each row's alignment point comes from `stackalign` (see {@link ElemMath#alignmentNRight}),
       * so this works the same way for every `stackalign` value.
       * @param {TableRow[]} rows - Changed in place.
       */
      processShifts(rows) {
          let maxLeftOfAlignPt = 0;
          let maxRightOfAlignPt = 0;

          for (const row of rows) {
              maxLeftOfAlignPt = Math.max(maxLeftOfAlignPt, row.data.length - row.nRight);
              maxRightOfAlignPt = Math.max(maxRightOfAlignPt, row.nRight);
          }

          for (const row of rows) {
              row.data = row.padOnLeft(row.data, maxLeftOfAlignPt - (row.data.length - row.nRight));
              row.data = row.padOnRight(row.data, maxRightOfAlignPt - row.nRight);
              row.nRight = maxRightOfAlignPt;
          }
      }

      /**
       * Draws the full-width `msline`s ({@link TableRow#addStackUnderline}) under every cell their rows
       * have now. Called once the stack's rows are lined up and before an `mlongdiv`'s divisor and
       * result are attached, so the lines cover the stack's columns and no others.
       * @param {TableRow[]} rows
       */
      drawStackUnderlines(rows) {
          for (const row of rows) {
              const stackLine = row.stackUnderline;
              if (!stackLine || row.data.length === 0) {
                  continue;
              }
              for (const cell of row.data) {
                  cell.underline = line(stackLine.thickness, stackLine.color);
              }
              for (const overhang of stackLine.overhangs) {
                  row.data[overhang.side === 'left' ? 0 : row.data.length - 1].overhangs.push(overhang);
              }
              row.stackUnderline = null;
          }
      }

      /**
       * The rows for one child on its own (an `mlongdiv` divisor or result), or one empty row if there is no child.
       * @param {Element | null} child
       * @returns {TableRow[]}
       */
      rowsFor(child) {
          /** @type {TableRow[]} */
          const rows = [];
          if (child) {
              this.processChild(child, rows, 0);
          } else {
              rows.push(this.emptyRow());
          }
          return rows;
      }

      /**
       * Merges `mlongdiv` divisor/result rows and delimiters per `longdivstyle`.
       * @param {Element | null} divisor - First child of `mlongdiv` (may be null).
       * @param {Element | null} result - Second child.
       * @param {TableRow[]} stackRows - Main stack body (from child 2 onward); its rows are changed.
       * @returns {TableRow[]} The rows to draw. For some styles this is a new array that also holds the result row.
       */
      addOnLongDivParts(divisor, result, stackRows) {
          /**
           * @param {TableRow} row
           * @returns {number} Count of trailing `NO_SPACE` cells from the right.
           */
          function countPaddingOnRight(row) {
              for (let i = row.data.length-1; i>=0; i--) {
                  const cell = row.data[i];
                  if (cell.data.textContent !== NO_SPACE) {
                      return row.data.length - 1 - i;
                  }
              }
              return row.data.length;
          }
          /**
           * @param {TableRow} row
           * @param {number} nKeep - Trailing empty cells to retain.
           * @returns {TableRow}
           */
          function removePaddingOnRight(row, nKeep) {
              let nDeletedRight = 0;

              for (let i = row.data.length-1; i>=0; i--) {
                  const cell = row.data[i];
                  if (cell.data.textContent !== NO_SPACE) {
                      break;
                  }
                  if (nKeep > 0) {
                      nKeep--;
                  } else {
                      row.data.pop();
                      nDeletedRight++;
                  }
              }

              row.data.push(...emptyCells(nKeep));

              row.nRight -= nDeletedRight - nKeep;
              return row;
          }

          const mathcolor = this.getAttr(this.stack, 'mathcolor', 'currentColor');

          if (stackRows.length == 0) {
              stackRows.push( this.emptyRow() );
          }

          // TODO: a divisor or result taller than one row isn't supported; only its first row is used.
          const divisorRows = this.rowsFor(divisor);
          const divisorRow = divisorRows[0];
          let iLastDivisorDigit = divisorRow.data.length-1;

          const resultRows = this.rowsFor(result);
          const resultRow = resultRows[0];

          switch (this.longdivstyle) {
              case 'left/\\right':
              case 'left)(right': {
                  // Easy case -- everything goes on first line
                  const leftDelim = new TableCell( this.longdivstyle === 'left/\\right' ? '/' : ')' );
                  const rightDelim = new TableCell( this.longdivstyle === 'left/\\right' ? '\\' : '(' );
                  stackRows[0].data = divisorRow.data.concat(
                      [leftDelim],
                      removePaddingOnRight(stackRows[0], 0).data,
                      [trailingCell([rightDelim].concat(resultRow.data))]);
                  stackRows[0].nRight += 1;
                  break;
              }

              case ':right=right': {
                  // Easy case -- everything goes on first line
                  stackRows[0].data = removePaddingOnRight(stackRows[0], 0).data.concat(
                      [trailingCell([new TableCell(':')].concat(divisorRow.data, [new TableCell('=')], resultRow.data))]);
                  stackRows[0].nRight += 1;
                  break;
              }

              case 'stackedrightright':
              case 'mediumstackedrightright':
              case 'shortstackedrightright': {
                  // mstack on left, vertical line down right side of mstack; divisor to the right of that, horizontal line, then result underneath
                  // need to assure there are at least two rows in the stack (already made sure there is one)
                  if (stackRows.length == 1) {
                      stackRows.push( this.emptyRow() );
                      this.processShifts(stackRows);
                  }

                  if (this.longdivstyle !== 'stackedrightright') {
                      const nLine1Padding = countPaddingOnRight(stackRows[0]);
                      const nLine2Padding = countPaddingOnRight(stackRows[1]);
                      const nRemove = Math.min(nLine1Padding, nLine2Padding);
                      stackRows[0] = removePaddingOnRight(stackRows[0], nLine1Padding - nRemove);
                      stackRows[1] = removePaddingOnRight(stackRows[1], nLine2Padding - nRemove);
                  }
                  const verticalLineLength = this.longdivstyle === 'shortstackedrightright' ? 1 :
                                             this.longdivstyle === 'mediumstackedrightright' ? 2 : stackRows.length;
                  // Rows 0 and 1 (which get the divisor and result) and every row the line runs down get
                  // a cell for the line's column. It is right of the row's alignment point; if it were
                  // counted on the left, processShifts would shift every other row one column right.
                  for (let i = 0; i < Math.max(verticalLineLength, 2); i++) {
                      const newCell = new TableCell(NO_SPACE);
                      if (i < verticalLineLength) {
                          newCell.addVerticalRule('right', mathcolor);
                      }
                      stackRows[i].data.push(newCell);
                      stackRows[i].nRight += 1;
                  }

                  // Add some padding on the left to the divisor and result to separate them from the line.
                  // Only for stackedrightright: in the other styles the divisor and result share columns with
                  // the stack, so the padding would widen those columns too. TODO: column spans might avoid that.
                  if (this.longdivstyle === 'stackedrightright') {
                      divisorRow.data[0].style += 'padding-left: 0.5em;';
                      resultRow.data[0].style += 'padding-left: 0.5em;';
                  }

                  const nCellsLargerResultThanDivisor = resultRow.data.length - divisorRow.data.length;
                  if (nCellsLargerResultThanDivisor > 0) {
                      divisorRow.data = divisorRow.padOnRight(divisorRow.data, nCellsLargerResultThanDivisor);
                  }
                  divisorRow.addUnderlineToCells(-divisorRow.nRight, divisorRow.data.length, MSLINETHICKNESS_MEDIUM, mathcolor);
                  divisorRow.addSpacingAfterRow = false;
                  stackRows[0].data = stackRows[0].data.concat(divisorRow.data);
                  stackRows[0].nRight += divisorRow.data.length;

                  stackRows[1].data = stackRows[1].data.concat(resultRow.data);
                  stackRows[1].nRight += resultRow.data.length;
                  break;
              }

              case 'stackedleftleft': {
                  // mstack on right, vertical line down left side of mstack; divisor to the left of that, horizontal line, then result underneath
                  // we need at least two stack elements for this layout
                  if (stackRows.length == 1) {
                      stackRows.push( this.emptyRow() );
                      this.processShifts(stackRows);
                  }

                  // First, add a row of padding on left and put a line down the right side of them
                  for (let i = 0; i < stackRows.length; i++) {
                      const newCell = new TableCell('');
                      newCell.addVerticalRule('left', mathcolor);
                      stackRows[i].data.unshift(newCell);
                  }

                  divisorRow.data[divisorRow.data.length-1].style += 'padding-right: 0.5em;';
                  resultRow.data[resultRow.data.length-1].style += 'padding-right: 0.5em;';

                  const nCellsLargerResultThanDivisor = resultRow.data.length - divisorRow.data.length;
                  if (nCellsLargerResultThanDivisor > 0) {
                      divisorRow.data = divisorRow.padOnLeft(divisorRow.data, nCellsLargerResultThanDivisor);
                  }
                  divisorRow.addUnderlineToCells(-divisorRow.nRight, divisorRow.data.length, MSLINETHICKNESS_MEDIUM, mathcolor);
                  divisorRow.addSpacingAfterRow = false;
                  stackRows[0].data = divisorRow.data.concat(stackRows[0].data);

                  stackRows[1].data = resultRow.data.concat(stackRows[1].data);
                  break;
              }

              case 'righttop': {
                  resultRow.addUnderline(MSLINETHICKNESS_MEDIUM, mathcolor);
                  resultRow.addSpacingAfterRow = false;
                  stackRows = resultRows.concat(stackRows);
                  this.processShifts(stackRows);

                  divisorRow.data[0].addVerticalRule('left', mathcolor);
                  divisorRow.addUnderlineToCells(-divisorRow.nRight, divisorRow.data.length, MSLINETHICKNESS_MEDIUM, mathcolor);
                  stackRows[1].data = stackRows[1].data.concat(divisorRow.data);
                  stackRows[1].nRight += divisorRow.data.length;
                  break;
              }

              case 'lefttop':
              case 'stackedleftlinetop': {
                  // left top -- divisor to left of stack, result new row on top (part of stack and underlined)
                  // First, put the result on top with a line underneath.
                  // The line spans the result and the stack (whose rows processShifts already lined up).
                  const nLineLeft = Math.max(resultRow.data.length - resultRow.nRight, stackRows[0].data.length - stackRows[0].nRight);
                  const nLineRight = Math.max(resultRow.nRight, stackRows[0].nRight);
                  resultRow.addUnderlineToCells(-nLineRight, nLineLeft + nLineRight, MSLINETHICKNESS_MEDIUM, mathcolor);
                  resultRow.addSpacingAfterRow = false;
                  stackRows = resultRows.concat(stackRows);
                  this.processShifts(stackRows);

                  if (this.longdivstyle === 'stackedleftlinetop') {
                      divisorRow.data[divisorRow.data.length-1].addVerticalRule('right', mathcolor);
                      divisorRow.addUnderlineToCells(-divisorRow.nRight, divisorRow.data.length, MSLINETHICKNESS_MEDIUM, mathcolor);
                  } else {
                      divisorRow.data = divisorRow.padOnRight(divisorRow.data, 1);
                      iLastDivisorDigit += 1;

                      divisorRow.data[iLastDivisorDigit].curvedLine = true;
                      divisorRow.data[iLastDivisorDigit].style = '';
                  }
                  stackRows[1].data = divisorRow.data.concat(stackRows[1].data);
                  break;
              }
          }
          this.processShifts(stackRows);
          if (this.longdivstyle === 'lefttop') {
              stackRows[0].data[iLastDivisorDigit].underline = line(MSLINETHICKNESS_MEDIUM, mathcolor);
          }
          return stackRows;
      }


      /**
       * Marks commas and decimal points (class `separator`) and the cells next to them
       * (`precedes-separator`, `follows-separator`) so {@link ElemMath#expandMStackElement} can
       * drop the padding between them. A column that holds only separators and blank cells is a
       * separator column, and all its cells are marked. The neighbor classes apply to whole
       * columns, so a column has the same width in every row.
       * @param {TableRow[]} stackRows
       */
      shrinkSeparatorColumns(stackRows) {
          /** @param {string} text */
          const isSeparator = (text) => this.separators.has(text);

          /** Columns whose cells precede or follow a separator. */
          const precedes = new Set();
          const follows = new Set();
          for (const row of stackRows) {
              row.data.forEach((cell, i) => {
                  if (isSeparator(cell.data.textContent)) {
                      cell.classes.add('separator');
                      if (i > 0) {
                          precedes.add(i - 1);
                      }
                      if (i + 1 < row.data.length) {
                          follows.add(i + 1);
                      }
                  }
              });
          }

          const nColumns = Math.max(0, ...stackRows.map(row => row.data.length));
          for (let i = 0; i < nColumns; i++) {
              // A trailing cell (see trailingCell) doesn't set column widths, so it doesn't count here.
              const texts = stackRows.filter(row => i < row.data.length && !row.data[i].inlineCells)
                  .map(row => row.data[i].data.textContent);
              if (texts.some(isSeparator) && texts.every(text => isSeparator(text) || text === NO_SPACE)) {
                  stackRows.forEach(row => row.data[i]?.classes.add('separator'));
                  if (i > 0) {
                      precedes.add(i - 1);
                  }
              }
          }

          for (const [columns, className] of [[precedes, 'precedes-separator'], [follows, 'follows-separator']]) {
              for (const i of columns) {
                  stackRows.forEach(row => row.data[i]?.classes.add(className));
              }
          }
      }

      /**
       * Serializes the laid-out {@link TableRow} model into a grid container (HTML `div.elem-math`) and cell `div`s.
       * @param {Element} el - `mstack` or `mlongdiv`.
       * @returns {HTMLDivElement} Root element with class `elem-math`.
       */
      expandMStackElement(el) {
          // Each cell gets half the character spacing on each side. A function, because the spacing can
          // depend on the carries, which are known only once the rows are made.
          const charSpacing = () => `calc(${this.charSpacing()} / 2)`;

          /**
           * Padding and alignment for a cell. Separators get no horizontal padding, and neither do the
           * sides of their neighbors that face them. This is set inline (not in the stylesheet) so the
           * cascade in the shadow root can't drop it.
           * @param {TableCell} cell
           * @returns {string}
           */
          const cellBoxStyle = (cell) => {
              if (cell.curvedLine) {
                  return 'padding-top: .1ex; padding-right: 0; padding-bottom: 0; padding-left: 0;';
              }
              if (cell.inlineCells) {
                  return 'padding: 0;';     // the boxes inside it have the padding
              }
              const isSeparator = cell.classes.has('separator');
              const pl = isSeparator || cell.classes.has('follows-separator') ? '0' : charSpacing();
              const pr = isSeparator || cell.classes.has('precedes-separator') ? '0' : charSpacing();
              const textAlign = this.separators.has(cell.data.textContent) ? 'center' : this.charAlign;
              return `padding-top: .1ex; padding-right: ${pr}; padding-bottom: 0; padding-left: ${pl}; text-align: ${textAlign};`;
          };

          /**
           * The boxes for a trailing cell's characters (see {@link trailingCell}): one per character,
           * padded like the grid's cells, with separators kept tight.
           * @param {TableCell[]} cells
           * @returns {HTMLDivElement[]}
           */
          const inlineBoxes = (cells) => {
              cells.forEach((cell, i) => {
                  if (this.separators.has(cell.data.textContent)) {
                      cell.classes.add('separator');
                      cells[i - 1]?.classes.add('precedes-separator');
                      cells[i + 1]?.classes.add('follows-separator');
                  }
              });
              return cells.map(cell => {
                  const box = document.createElement('div');
                  box.className = 'elem-math-cell';
                  box.setAttribute('style', `${cellBoxStyle(cell)}${cell.style}`);
                  setSourceId(box, cell.sourceId, cell.sourceOffset);
                  box.appendChild(cell.data);
                  return box;
              });
          };

          /** @type {TableRow[]} */
          let stackRows = [];
          const isLongDiv = el.localName === 'mlongdiv';
          // mlongdiv's first two children are the divisor and the result; addOnLongDivParts places them.
          this.processChildren(el, stackRows, 0, 0, isLongDiv ? 2 : 0);
          this.processShifts(stackRows);
          this.drawStackUnderlines(stackRows);
          if (isLongDiv) {
              stackRows = this.addOnLongDivParts(el.children[0], el.children[1], stackRows);
          }

          if (stackRows.length > 0) {
              stackRows[stackRows.length-1].addSpacingAfterRow = false;
          }

          this.shrinkSeparatorColumns(stackRows);

          const gridRoot = document.createElement('div');
          gridRoot.setAttribute('class', 'elem-math');

          const maxColumns = stackRows.reduce((max, row) => Math.max(max, row.data.length), 0);
          if (maxColumns > 0) {
              // A trailing cell spans into an extra flexible column (see trailingCell).
              const hasTrailingCell = stackRows.some(row => row.data.some(cell => cell.inlineCells));
              gridRoot.style.gridTemplateColumns = `repeat(${maxColumns}, max-content)${hasTrailingCell ? ' minmax(0, 1fr)' : ''}`;
          }

          // Overhangs that stick out past the first or last column; the grid is padded to make room.
          const outerOverhangs = { left: ['0px'], right: ['0px'] };

          let rowIndex = 1;
          for (const row of stackRows) {
              this.gridRows.push(rowIndex);
              for (let colIndex = 0; colIndex < row.data.length; colIndex++) {
                  const cellData = row.data[colIndex];
                  const htmlCell = document.createElement('div');
                  htmlCell.className = 'elem-math-cell';
                  if (cellData.verticalRule) {
                      htmlCell.classList.add('elem-math-vrule-cell');
                  }
                  if (cellData.curvedLine) {
                      const curve = document.createElement('div');
                      curve.className = 'curved-line';
                      curve.textContent = NON_BREAKING_SPACE;
                      htmlCell.appendChild(curve);
                      cellData.data.textContent = NON_BREAKING_SPACE;
                      htmlCell.appendChild(cellData.data);
                  } else if (cellData.inlineCells) {
                      htmlCell.append(...inlineBoxes(cellData.inlineCells));
                  } else {
                      htmlCell.appendChild(cellData.data);
                  }

                  htmlCell.setAttribute('style', `${cellBoxStyle(cellData)}${cellData.style}${cellData.verticalRule}`);
                  if (!cellData.curvedLine) {
                      htmlCell.classList.add(...cellData.classes);
                  }
                  setSourceId(htmlCell, cellData.sourceId, cellData.sourceOffset);
                  htmlCell.style.gridRow = rowIndex.toString();
                  if (cellData.inlineCells) {
                      // Span to the end of the grid; the rest of this row is only padding.
                      htmlCell.style.display = 'flex';
                      htmlCell.style.alignItems = 'baseline';
                      htmlCell.style.gridColumn = `${colIndex + 1} / -1`;
                      gridRoot.appendChild(htmlCell);
                      break;
                  }
                  htmlCell.style.gridColumn = (colIndex + 1).toString();
                  gridRoot.appendChild(htmlCell);
              }

              // The row's underlines are the top borders of a spacer row after it, so that they are
              // straight even when a cell (an mfrac, say) goes lower than the rest of the row.
              const hasUnderline = !!row.underline || row.data.some(cell => cell.underline);
              if (row.addSpacingAfterRow || hasUnderline) {
                  const spacerRow = rowIndex + 1;
                  for (let colIndex = 0; colIndex < row.data.length; colIndex++) {
                      const cellData = row.data[colIndex];
                      const newCell = document.createElement('div');
                      newCell.className = 'elem-math-cell elem-math-spacer';
                      if (!row.addSpacingAfterRow) {
                          newCell.classList.add('elem-math-line-only');
                      }
                      if (cellData.verticalRule) {
                          // Continue the vertical rule through the spacer row.
                          newCell.classList.add('elem-math-vrule-cell');
                          newCell.setAttribute('style', cellData.verticalRule);
                      }
                      const underline = cellData.underline || row.underline;
                      if (underline) {
                          newCell.style.borderTop = underline;
                      }
                      const cellOverhangs = cellData.overhangs.concat(row.overhangs.filter(overhang =>
                          overhang.side === 'left' ? colIndex === 0 : colIndex === row.data.length - 1));
                      for (const overhang of cellOverhangs) {
                          const overhangLine = document.createElement('div');
                          overhangLine.className = 'elem-math-overhang';
                          overhangLine.style.width = overhang.length;
                          overhangLine.style.borderTop = line(overhang.thickness, overhang.color);
                          overhangLine.style[overhang.side === 'left' ? 'right' : 'left'] = '100%';
                          newCell.appendChild(overhangLine);
                          if (overhang.side === 'left' ? colIndex === 0 : colIndex === maxColumns - 1) {
                              outerOverhangs[overhang.side].push(overhang.length);
                          }
                      }
                      newCell.style.gridColumn = (colIndex + 1).toString();
                      newCell.style.gridRow = spacerRow.toString();
                      gridRoot.appendChild(newCell);
                  }
                  rowIndex += 1;
              }

              rowIndex += 1;
          }

          gridRoot.style.paddingLeft = `max(${outerOverhangs.left.join(', ')})`;
          gridRoot.style.paddingRight = `max(${outerOverhangs.right.join(', ')})`;
          return gridRoot;
      }
  }

  /** Axis height in em, for `align="axis"`: about where the math axis is in common math fonts. */
  const AXIS_HEIGHT = 0.25;

  /**
   * Applies the `align` attribute of an `mstack` or `mlongdiv` (MathML 4, 3.6.1.2, which uses
   * mtable's values): which point of the stack goes on the surrounding baseline. `top`, `bottom`
   * and `center` place that edge or the center of the stack, `baseline` (the default) also centers
   * it, and `axis` centers it on the math axis. With a row number (negative counts from the
   * bottom), the point is in that row, and `baseline` and `axis` use the row's baseline.
   * CSS can't express these, so the grid is measured once it's in the document, and again when
   * web fonts have loaded.
   * @param {Element} el - `mstack` or `mlongdiv`.
   * @param {HTMLElement} gridRoot
   * @param {number[]} gridRows - The grid row of each row of the stack.
   */
  function alignStack(el, gridRoot, gridRows) {
      let [keyword, rowNumber] = (el.getAttribute('align') || '').trim().replace(/[A-Z]/g, c => c.toLowerCase()).split(/\s+/);
      if (!['top', 'bottom', 'center', 'baseline', 'axis'].includes(keyword)) {
          if (keyword) console.warn(`Unknown mstack align attr value: "${keyword}"; using "baseline"`);
          keyword = 'baseline';
      }
      // A row number that isn't an integer or is out of range is ignored.
      const n = /^[+-]?\d+$/.test(rowNumber || '') ? parseInt(rowNumber) : 0;
      const iRow = n > 0 ? n - 1 : gridRows.length + n;
      const row = n !== 0 && iRow >= 0 && iRow < gridRows.length ? String(gridRows[iRow]) : '';

      /** A zero-size box at the end of `parent`'s line: its bottom is that line's baseline. */
      const baselineOf = (/** @type {Element} */ parent) => {
          const probe = document.createElement('span');
          probe.style.cssText = 'display: inline-block; width: 0; height: 0;';
          parent.appendChild(probe);
          const y = probe.getBoundingClientRect().bottom;
          probe.remove();
          return y;
      };
      const align = () => {
          gridRoot.style.verticalAlign = '';
          const box = gridRoot.getBoundingClientRect();
          if (box.height === 0) {
              return;     // not displayed
          }
          const baseline = baselineOf(/** @type {Element} */ (gridRoot.parentNode));
          const cells = row ? Array.from(gridRoot.children).filter(cell => /** @type {HTMLElement} */ (cell).style.gridRow === row) : [];
          const top = cells.length ? Math.min(...cells.map(cell => cell.getBoundingClientRect().top)) : box.top;
          const bottom = cells.length ? Math.max(...cells.map(cell => cell.getBoundingClientRect().bottom)) : box.bottom;
          const target = keyword === 'top' ? top : keyword === 'bottom' ? bottom :
                         cells.length && keyword !== 'center' ? baselineOf(cells[0]) : (top + bottom) / 2;
          // vertical-align raises the grid; raise it so `target` lands on the baseline (or the axis).
          const axis = keyword === 'axis' && !cells.length ? AXIS_HEIGHT : 0;
          gridRoot.style.verticalAlign = `calc(${target - baseline}px + ${axis}em)`;
      };
      align();
      document.fonts?.ready.then(align);
  }

  /**
   * Keep {@code el} available to MathCAT while drawing the grid. Clipping leaves
   * the element in the accessibility tree; aria-hidden would remove it.
   * @param {HTMLElement} el
   */
  function hideFromSight(el) {
      el.style.position = 'absolute';
      el.style.width = '1px';
      el.style.height = '1px';
      el.style.padding = '0';
      el.style.margin = '-1px';
      el.style.overflow = 'hidden';
      el.style.clipPath = 'inset(50%)';
      el.style.whiteSpace = 'nowrap';
      el.style.border = '0';
  }

  /**
   * Like {@link hideFromSight}, for an element that stays inside a math element next to other content.
   * Absolute positioning is not used: Firefox moves the MathML that follows an absolutely positioned
   * MathML child onto a new line. Zero size plus clip-path hides it in Chrome and Firefox (Firefox does
   * not clip MathML with overflow alone) and keeps it in the accessibility tree.
   * @param {HTMLElement} el
   */
  function hideFromSightInMath(el) {
      el.style.width = '0';
      el.style.height = '0';
      el.style.padding = '0';
      el.style.margin = '0';
      el.style.border = '0';
      el.style.overflow = 'hidden';
      el.style.clipPath = 'inset(50%)';
  }

  /**
   * Draws `mstack` / `mlongdiv` as a CSS grid in an aria-hidden shadow host.
   * The original element stays in the document so MathCAT can serialize it.
   *
   * @param {Element} el - `mstack` or `mlongdiv` node still in the document.
   * @returns {null}
   */
  function transformElemMath(el) {
      const gridHost = document.createElement('span');
      gridHost.setAttribute('aria-hidden', 'true');
      // Draw with the stack's own font, size and color (from its math, mstyle, mathsize, mathcolor or CSS),
      // since the grid may end up outside the math. Elementary math is always laid out left to right
      // (MathML 4, 3.6), even in a right-to-left math.
      const stackStyle = getComputedStyle(el);
      gridHost.style.fontFamily = stackStyle.fontFamily;
      gridHost.style.fontSize = stackStyle.fontSize;
      gridHost.style.color = stackStyle.color;
      gridHost.style.direction = 'ltr';
      const shadowRoot = gridHost.attachShadow({ mode: 'open' });
      shadowRoot.appendChild(_MathTransforms.getCSSStyleSheet());
      const elemMath = new ElemMath(el);
      const gridRoot = elemMath.expandMStackElement(el);
      gridRoot.setAttribute('aria-hidden', 'true');
      shadowRoot.appendChild(gridRoot);

      // When the stack is the whole math, keep that math's markup free of the
      // visual host. MathCAT serializes the math element NVDA lands on.
      const mathAncestor = el.closest('math');
      const soleChild = mathAncestor && mathAncestor.childElementCount === 1 && mathAncestor.firstElementChild === el;
      if (mathAncestor && !soleChild) {
          // The stack shares the math with other content, so the drawing has to stay
          // inside the math. MathML Core only renders HTML inside a token element such
          // as mtext (an HTML span directly in MathML is not rendered at all). The
          // original stack stays next to it, clipped but still in the accessibility tree.
          const mtext = document.createElementNS(MATHML_NS, 'mtext');
          mtext.setAttribute('aria-hidden', 'true');
          mtext.appendChild(gridHost);
          el.before(mtext);
          hideFromSightInMath(/** @type {HTMLElement} */ (el));
          alignStack(el, gridRoot, elemMath.gridRows);
          return null;
      }

      // The stack is the whole math (or isn't in one). The drawing goes next to it in a wrapper that
      // takes the math's place in the page: inline for inline math, so a sentence isn't broken, and a
      // centered block for display="block", as MathML Core lays out block math.
      const anchor = soleChild ? mathAncestor : el;
      const isBlock = soleChild && getComputedStyle(mathAncestor).display.startsWith('block');
      const wrap = document.createElement(isBlock ? 'div' : 'span');
      wrap.style.position = 'relative';
      if (isBlock) {
          wrap.style.textAlign = 'center';
      } else {
          wrap.style.display = 'inline-block';
      }
      anchor.before(wrap);
      wrap.append(anchor, gridHost);
      hideFromSight(/** @type {HTMLElement} */ (anchor));
      if (!isBlock) {
          // A display="block" math on its own has no surrounding text to align with.
          alignStack(el, gridRoot, elemMath.gridRows);
      }

      return null;
  }

  _MathTransforms.add('mstack', transformElemMath, ELEM_MATH_CSS);
  /** `mlongdiv` reuses the same transform; styles are registered once on `mstack`. */
  _MathTransforms.add('mlongdiv', transformElemMath);

  /***
   * Handles all the linebreaking and indenting attributes in MathML on "mo".
   * Does this by creating an mtable, with an mtr for each line that is created.
   * Note: this uses ShadowDOM which means there can be problems (such as with href).
  ***/
  // @ts-check
  /* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
  /* vim: set ts=4 et sw=4 tw=80: */
  /* See the file ../LICENSE.txt for the LICENSE of this file. */

  const MTABLE_HAS_LINEBREAKS = 'data-has-linebreaks';

  // bit of a hack to pass the info to where it is needed without adding it as a param for several layers of calls
  const MTABLE_LINEBREAKS_ATTR = 'data-max-linebreak-width';
  const INDENT_ATTRS = 'data-saved-indent-attrs';
  const INDENT_AMOUNT = 'data-x-indent';

  const ELEMENT_DEPTH = 'data-nesting-depth';

  /******* Values used for indenting  *******/

  // Value used if it can't find a good alignment char on previous line
  const FALLBACK_INDENT_AMOUNT = '3em';


  /******* Values used for linebreaking  *******/

  // Linebreaking computes a penalty for breaking at a certain point.
  // Currently depth of the <mo> and emptiness of the line are used

  // Weighting between depth and fill
  const DEPTH_PENALTY_TO_FILL_PENALTY_RATIO = 3.0;

  // Amount to scale down penalty if labelled as a good break point
  const GOOD_PENALTY_SCALE_FACTOR = 3.0;

  // Amount to scale up penalty if labelled as a bad break point
  const BAD_PENALTY_SCALE_FACTOR = 3.0;

  // Ideal amount to fill a line -- typically display equations don't fill a line to "balance" being indented
  const LINE_FILL_TARGET = 0.9;

  const EMBELLISHED_ELEMENT_NAMES = [
      'msub', 'msub', 'msubsup', 'mover', 'munder', 'munderover', 'mfrac', 'mmultiscripts'
  ];

  // Hack to close over the shadowRoot so it can be accessed deep down
  var shadowRoot = (function () {
      var root = null;
      var emInPixels = 0;
      var breakWidth = 0;

      return {
          set: function (shadow, em, width) {
              root = shadow;
              emInPixels = em;
              breakWidth = width;
          },

          get: function () {
              return root;
          },

          getEmInPixels: function () {
              return emInPixels;
          },

          getBreakWidth: function () {
              return breakWidth;
          }
      };
  })();

  /**
   * Look first in the shadowRoot for the 'id'; if not found, check the whole document
   * @param {string} id 
   * @returns {Element | null}
   */
  function getElementByIdEverywhere(id) {
      const found = shadowRoot.get().getElementById(id);
      if (found) {
          return found;
      }
      return document.getElementById(id);
  }

  /**
   * Creates a new MathML element
   * @param {string} tagName 
   * @returns {Element}
   */
  function newElement(tagName) {
      // Create an empty <mrow>.
      return document.createElementNS(MATHML_NS, tagName);
  }

  /**
   * Copies the attributes from 'source' to 'target'
   * 'target' is unchanged.
   * @param {Element} target
   * @param {Element} source 
   * @returns {Element}       // target
   */
  function copyAttributes(target, source) {
      const attrs = source.attributes;
      for (let i = 0; i < attrs.length; i++) {
          target.setAttribute(attrs[i].name, attrs[i].value);
      }
      return target;
  }
  /**
   * Looks at 'element' and its ancestors to see if the value is set on an attr; if so, it is returned.
   * @param {Element} element 
   * @param {string} attrName 
   * @param {string} defaultVal
   * @returns {string} 
   */
  function getMathMLAttrValueAsString(element, attrName, defaultVal) {
      let lookingForMathElement = true;
      do {
          if (element.hasAttribute(attrName)) {
              return element.getAttribute(attrName);
          }
          lookingForMathElement = (element.tagName !== 'math');
          element = element.parentElement;
      } while (lookingForMathElement);
      return defaultVal;
  }

  /**
   * @returns {Element}
   */
  function createLineBreakMTable() {
      const mtable = newElement('mtable');
      mtable.setAttribute(MTABLE_HAS_LINEBREAKS, "true");
      mtable.setAttribute('displaystyle', "true");        // currently ok because only display math is linebroken
      return mtable;
  }

  /**
   * 
   * @param {Element} mtd 
   * @returns {boolean}
   */
  function isInLineBreakTable(mtd) {
      return mtd.tagName === 'mtd' &&
          mtd.parentElement.tagName === 'mtr' &&
          mtd.parentElement.parentElement.tagName === 'mtable' &&
          mtd.parentElement.parentElement.hasAttribute(MTABLE_HAS_LINEBREAKS);
  }

  /**
   * 
   * @param {Element} child 
   * @returns {Element}
   */
  function createNewTableRowWithChild(child) {
      const mtr = newElement('mtr');
      const mtd = newElement('mtd');
      mtd.appendChild(child);
      mtr.appendChild(mtd);
      return mtr;
  }

  /**
   * 
   * @param {Element} mo
   * @param {'first' | 'middle' | 'last'}  firstMiddleOrLast
   * @returns {Object}
   */
  function computeIndentAttrObject(mo, firstMiddleOrLast) {
      const attrObject = {};

      let linebreakstyle = getMathMLAttrValueAsString(mo, 'linebreakstyle', 'before');
      if (linebreakstyle === 'infixLineBreakStyle') {
          linebreakstyle = getMathMLAttrValueAsString(mo, 'infixLineBreakStyle', 'before');
      }
      attrObject.linebreakstyle = linebreakstyle;

      attrObject.indentAlign = getMathMLAttrValueAsString(mo, 'indentalign', 'auto');
      attrObject.indentShift = getMathMLAttrValueAsString(mo, 'indentshift', '0px');
      if (firstMiddleOrLast == 'first') {
          attrObject.indentAlign = getMathMLAttrValueAsString(mo, 'indentalignfirst', attrObject.indentAlign);
          attrObject.indentShift = getMathMLAttrValueAsString(mo, 'indentshiftfirst', attrObject.indentShift);
      } else if (firstMiddleOrLast === 'last') {
          attrObject.indentAlign = getMathMLAttrValueAsString(mo, 'indentalignlast', attrObject.indentAlign);
          attrObject.indentShift = getMathMLAttrValueAsString(mo, 'indentshiftlast', attrObject.indentShift);
      }
      attrObject.indentShift = convertToPx(mo, attrObject.indentShift);   // do conversion at most once
      attrObject.target = getMathMLAttrValueAsString(mo, 'indenttarget', '');
      attrObject.firstMiddleOrLast = firstMiddleOrLast;
      return attrObject;
  }
  /**
   * Stores the attrs used for indenting on the 'mtd' so they can be found easily later
   * @param {Element} mtd
   * @param {Element} mo
   */
  function storeLineBreakAttrsOnMtd(mtd, mo) {
      /** @type {'first' | 'middle' | 'last'} */
      let firstMiddleOrLast = 'middle';
      if (mtd.parentElement === mtd.parentElement.parentElement.firstElementChild) {
          firstMiddleOrLast = 'first';
      } else if (mtd.parentElement === mtd.parentElement.parentElement.lastElementChild) {
          firstMiddleOrLast = 'last';
      }
      mtd.setAttribute(INDENT_ATTRS, JSON.stringify(computeIndentAttrObject(mo, firstMiddleOrLast)));
  }

  /**
   * Either create a new (linebreak) mtable with the new table row or if it already exists, add the row
   * It exists if we stopped at a <mtd> and it is an mtable inserted for linebreaking purposes
   * @param {Element} parent              // 'mtd' if stopped in existing table, otherwise some non-mrow element
   * @param {Element} upToBreak           // the first part of the split line
   * @param {Element} afterBreak          // the remainder of the current line
   * @returns {Element}                   // the last row added to the table (one or two rows are created)
   */
  function addNewLineBreakRow(parent, upToBreak, afterBreak) {
      const mtr = createNewTableRowWithChild(upToBreak);
      if (isInLineBreakTable(parent)) {
          // upToBreak/afterBreak were the same line, but uptToBreak was split off into a new mrow and is not part of parent
          // parent has the indenting info on it and it applies to the upToBreakLine, so we need to move it over
          copyAttributes(mtr.firstElementChild, parent);
          while (parent.attributes.length > 0) {
              parent.removeAttributeNode(parent.attributes[0]);
          }
          parent.parentElement.parentElement.insertBefore(mtr, parent.parentElement);
          return parent.parentElement;          // parent === afterBreak.parentElement
      } else {
          const mtable = createLineBreakMTable();
          mtable.setAttribute("style", "width: 100%");        // make sure there is room for alignment
          mtable.appendChild(mtr);
          afterBreak.replaceWith(mtable);
          mtable.appendChild(createNewTableRowWithChild(afterBreak));
          return mtable.lastElementChild;
      }
  }

  /**
   * Splits the line at the 'mo' -- at beginning/end of line depending on 'linebreakstyle'
   * @param {Element} mo      // operator to split
   * @returns {Element}       // the last row added to the table 
   */
  function splitLine(mo) {
      // break before the <mo> or after it...
      let linebreakstyle = getMathMLAttrValueAsString(mo, 'linebreakstyle', 'before');
      if (linebreakstyle === 'infixLineBreakStyle') {
          linebreakstyle = getMathMLAttrValueAsString(mo, 'infixLineBreakStyle', 'before');
      }

      // walk up tree from <mo> splitting <mrow>s (mrow structure is preserved)
      let upToBreak = null;           // the first part of the line (the later part stays in the 'mrow's) 
      let breakElement = mo;          // the element we break on as we move to the root

      // FIX: should check operator dictionary to see if 'mo' is infix or if 'form' is set here or on an ancestor
      //      in leu of that, this test to see if there is something on left/right is not a correct infix test (e.g, 2nd '-' in "--a") if not well structured
      if (mo.previousElementSibling !== null && mo.nextElementSibling !== null) {
          mo.setAttribute('form', 'infix');
      }
      let parent = breakElement.parentElement;
      for (; parent.tagName === 'mrow'; parent = parent.parentElement) {
          let newMRow = newElement('mrow');

          // walk across the <mrow> pulling out children and putting them into a new <mrow>
          while (parent.firstElementChild) {
              const child = parent.firstElementChild;
              if (child === breakElement) {                       // found the split point
                  if (linebreakstyle === 'after') {
                      newMRow.appendChild(child);                 // put on current row
                      linebreakstyle = 'before';                  // everything else is in subsequent row
                      break;
                  } else if (linebreakstyle === 'duplicate') {
                      linebreakstyle = 'before';                  // everything else is in subsequent row 
                      newMRow.appendChild(child.cloneNode(true)); // leave 'child' in tree so it starts new line
                  }
                  // if 'before'/'duplicate', 'child' is at the start of the next row
                  break;
              }
              newMRow.appendChild(child);
          }

          breakElement = parent;
          if (upToBreak) {
              newMRow.appendChild(upToBreak);
          }
          upToBreak = (newMRow.children.length === 1) ? newMRow.firstElementChild : newMRow; // avoid needlessly nesting <mrow>s
      }
      if (breakElement.tagName === 'mrow' && breakElement.children.length === 1) {
          const newBreakElement = breakElement.firstElementChild;
          breakElement.replaceWith(newBreakElement);       // remove extra mrow (hides <mo>)
          breakElement = newBreakElement;
      }
      return addNewLineBreakRow(parent, upToBreak, breakElement);
  }

  /**
   * 
   * @param {Element} mo 
   * @returns {Element}
   */
  function computeLineBreakRoot(mo) {
      let mrow = mo;
      let parent = mo.parentElement;
      while (parent.tagName === 'mrow' || parent.tagName === 'mstyle' || parent.tagName === 'mpadded') {
          mrow = parent;
          parent = parent.parentElement;
      }
      return mrow;
  }

  /**
   * Finds all the forced linebreaks, splits the lines, and stores the indent info on the 'mtd'
   * @param {Element} math 
   */
  function splitIntoLinesAtForcedBreaks(math, maxLineWidth) {
      const forcedBreakElements = math.querySelectorAll('mo[linebreak="newline"]');
      if (forcedBreakElements.length === 0) {
          // pre-compute depth info since it will be used many times in linebreaking and (auto) indentation
          // do before splitting line because that ruins depth computation for indentation
          return;
      }

      /** @type {Element} */
      let lastRow = null;
      // for each forced linebreak, add a new row to the table
      forcedBreakElements.forEach(mo => {
          lastRow = splitLine(mo);
      });

      // store linebreak info on the <mtd> so we can get it later
      // because the info goes on the line after the <mo>, it is easier to do this in a second pass once all the <mtd>s exist
      const tableChildren = lastRow.parentElement.children;
      storeLineBreakAttrsOnMtd(tableChildren[0].firstElementChild, tableChildren[0].firstElementChild);
      for (let i = 0; i < forcedBreakElements.length; i++) {
          storeLineBreakAttrsOnMtd(tableChildren[i + 1].firstElementChild, forcedBreakElements[i]);
      }
  }

  /**
   * Returns true if first line of math
   * @param {Element} mtr
   * returns {boolean}
   */
  function isFirstRow(mtr) {
      return mtr === mtr.parentElement.firstElementChild;
  }

  /**
   * Find the leftMostChild not counting an mspace
   * @param {Element} element 
   */
  function leftMostChild(element) {
      while (element.children.length > 0) {
          element = element.firstElementChild;
      }
      return (element.tagName == 'mspace') ? element.nextElementSibling : element;
  }

  /**
   * Left edge of the first item drawn on the line in 'mtd', skipping the indentation mspace.
   * Indent targets are also measured as element boxes, so this compares like with like: Chrome puts an
   * operator's lspace outside the mo's box and Firefox puts it inside, but the same on both lines.
   * Only plain grouping elements are descended into, so a fraction or script counts as one item.
   * @param {Element} mtd
   * @returns {number}
   */
  function lineContentLeft(mtd) {
      let element = mtd.firstElementChild;
      while (element && element.tagName === 'mspace') {
          element = element.nextElementSibling;
      }
      while (element && (element.tagName === 'mrow' || element.tagName === 'mstyle') && element.firstElementChild) {
          element = element.firstElementChild;
          while (element.tagName === 'mspace' && element.nextElementSibling) {
              element = element.nextElementSibling;
          }
      }
      return (element || mtd).getBoundingClientRect().left;
  }

  function isMatchLessThanHalfWay(xStart, indent, maxWidth) {
      return (indent - xStart) <= 0.5 * maxWidth;
  }

  /**
   * Return the operators that match 'char'. For the match, "+"/"-" match each other 
   * @param {Element[]} operators 
   * @param {string} char 
   * @returns {Element[]}
   */
  function filterOnCharMatch(operators, char) {
      if (char === '-') {
          char = '+';
      }
      return operators.filter(function (operator) {
          let opChar = operator.textContent.trim();
          if (opChar === '-') {
              opChar = '+';
          }
          return char === opChar;
      })
  }
  /**
   * Look through all the previous lines and find a good indent 
   * Potential breakpoints are those 'mo's at the same depth as the 'mo' that starts the current line
   * Preference is given to an 'mo' with the same char (i.e, if we have a '+', find another '+' at the same depth).
   * Of those 'mo' that match, the one with the minimum amount of indent is chosen so that more fits on that line.
   * @param {Element} mtd
   * @returns {number}
   */
  function computeAutoShiftAmount(mtd) {
      if (isFirstRow(mtd.parentElement)) {
          return 0;
      }

      const mo = leftMostChild(mtd);
      if (!mo.hasAttribute(ELEMENT_DEPTH)) {
          console.log(`Linebreaking error: depth not set on ${mo.tagName} with content '${mo.textContent.trim()}'`);
      }
      const moDepth = mo.getAttribute(ELEMENT_DEPTH);
      const moChar = mo.textContent.trim();

      let minIndentAmount = 10e20;
      let operatorMatched = false;
      const xStart = mtd.getBoundingClientRect().left;
      const maxWidth = parseFloat(mtd.parentElement.parentElement.getAttribute(MTABLE_LINEBREAKS_ATTR));     // stored on mtable
      let previousLine = mtd.parentElement.previousElementSibling;
      while (previousLine) {
          const previousLineOperators = getAllBreakPoints(previousLine.firstElementChild).filter(
              operator => moDepth === operator.getAttribute(ELEMENT_DEPTH)
          );
          previousLineOperators.length === 0 ? 'none' : previousLineOperators[0].textContent.trim();
          const previousLineMatches = filterOnCharMatch(previousLineOperators, moChar);
          let indent = previousLineMatches.length === 0 ? minIndentAmount : previousLineMatches[0].getBoundingClientRect().left;
          if (isMatchLessThanHalfWay(xStart, indent, maxWidth)) {
              // characters match
              if (indent < minIndentAmount || !operatorMatched) {
                  operatorMatched = true;
                  minIndentAmount = indent;
              }
          }
          indent = previousLineOperators.length === 0 ? minIndentAmount : previousLineOperators[0].getBoundingClientRect().left;
          if (!operatorMatched && isMatchLessThanHalfWay(xStart, indent, maxWidth)) {
              minIndentAmount = Math.min(indent, minIndentAmount);
          }

          previousLine = previousLine.previousElementSibling;
      }

      // if there were no matches, do a fixed amount of indents
      if (minIndentAmount == 10e20) {
          return convertToPx(mo, FALLBACK_INDENT_AMOUNT);
      }
      return minIndentAmount - xStart;
  }

  /**
   * Adds shift amounts to the mtd
   * The amount is finalized in a pass after linebreaking.
   * It is not done now because center/right alignment positioning would mess up linebreaking
   * @param {Element} mtd
   * @param {string} alignment    // should be one of 'left'|'center'|'right'
   * @param {number} shiftAmount 
   */
  function setupLineShifts(mtd, alignment, shiftAmount) {
      mtd.setAttribute('style', `text-align: ${alignment};`);

      // Igalia chrome's core implementation seems to require an mrow around the contents of the mtd (6/2020), so stick mspace in mrow
      const mspace = newElement('mspace');
      mspace.setAttribute('width', shiftAmount.toString() + 'px');
      mtd.setAttribute(INDENT_AMOUNT, shiftAmount.toString());        // save so linebreaking knows where the line starts
      if (mtd.children.length !== 1 || mtd.firstElementChild.tagName !== 'mrow') {
          console.log(`unexpected element '${mtd.firstElementChild.tagName}' encountered while trying to indent line`);
          return;
      }
      const mrow = mtd.firstElementChild;

      if (alignment === 'right') {
          mrow.appendChild(mspace);
      } else {
          // works for both 'left' and 'center'
          mrow.insertBefore(mspace, mrow.firstElementChild);
          if (alignment === 'left') {
              // 'shiftAmount' is measured from the mtd's left edge, but the line's first item does not start
              // there: an mtd can have padding (Chrome uses MathML Core's default; Firefox has none), and a
              // leading operator has lspace. Now that the line is left aligned, measure where the first item
              // actually starts and correct the mspace so it starts at mtd left + shiftAmount.
              const error = lineContentLeft(mtd) - (mtd.getBoundingClientRect().left + shiftAmount);
              if (Math.abs(error) > 0.5) {
                  const corrected = Math.max(0, shiftAmount - error);
                  mspace.setAttribute('width', corrected.toString() + 'px');
                  mtd.setAttribute(INDENT_AMOUNT, corrected.toString());
              }
          }
      }
      return;
  }

  /**
   * Return the amount of indent that should happen if we break on 'mo'
   * @param {Element} mo          // mo or mtd
   * @param {number} xLineStart 
   * @param {Object} indentAttrs 
   * @returns {number}
   */
  function computeIndentAmount(mo, xLineStart, indentAttrs) {
      let indentShiftAsPx = parseFloat(indentAttrs.indentShift);
      let indentAlign = indentAttrs.indentAlign;
      if (indentAlign === 'id') {
          const elementWithID = getElementByIdEverywhere(indentAttrs.target);
          if (elementWithID) {
              return elementWithID.getBoundingClientRect().left - xLineStart + indentShiftAsPx;
          }
          indentAlign = 'auto';
      }

      if (indentAlign == 'auto') {
          if (indentAttrs.firstMiddleOrLast !== 'first') {
              // since it isn't the first line, 'mtd' (in a linebreaking mtable) must be a parent 
              while (mo.tagName !== 'mtd' && !mo.parentElement.parentElement.hasAttribute(MTABLE_HAS_LINEBREAKS)) {
                  mo = mo.parentElement;
              }
              indentShiftAsPx += computeAutoShiftAmount(mo);
          }
      }
      return indentShiftAsPx;
  }

  /**
   * Indent the line
   * @param {Element} mtd 
   */
  function indentLine(mtd) {
      if (mtd.hasAttribute(INDENT_AMOUNT)) {
          return;         // already processed
      }
      const indentAttrs = JSON.parse(mtd.getAttribute(INDENT_ATTRS));

      const xLineStart = mtd.getBoundingClientRect().left;
      let indentShiftAsPx = computeIndentAmount(mtd, xLineStart, indentAttrs);
      let indentAlign = indentAttrs.indentAlign;
      if (indentAlign === 'id') {
          const elementWithID = getElementByIdEverywhere(indentAttrs.target);
          if (elementWithID && !mtd.querySelector('#' + indentAttrs.target)) {    // don't try to align with 'id' in same line
              setupLineShifts(mtd, 'left', indentShiftAsPx);
              return;
          }
          indentAlign = 'auto';
      }

      if (indentAlign == 'auto') {
          indentAlign = 'left';
      }
      setupLineShifts(mtd, indentAlign, indentShiftAsPx);
      return;
  }

  /**
   * Returns the outermost embellishment of an 'mo'
   * @param {Element} mo 
   * @returns {Element}
   */
  function expandToEmbellishedElement(mo) {
      let el = mo;
      let parent = mo.parentElement;
      do {
          if (parent.firstElementChild !== mo || !EMBELLISHED_ELEMENT_NAMES.includes(parent.tagName)) {
              if (el !== mo) {
                  if (!mo.hasAttribute(ELEMENT_DEPTH)) {
                      console.log(`Linebreaking error: depth not set on ${mo.tagName} with content '${mo.textContent.trim()}'`);
                  }
                  el.setAttribute(ELEMENT_DEPTH, mo.getAttribute(ELEMENT_DEPTH));  // lift depth setting
              }
              return el;
          }
          el = parent;
          parent = parent.parentElement;
      } while (parent);
      console.log(`In linebreaking in expandToEmbellishedElement: unexpected loop termination. mo = '${mo.tagName}'`);
      return mo;      // shouldn't get here
  }

  /**
   * Return all the potential break points inside 'element' (math or mtd)
   * @param {Element} element 
   * @returns {Element[]}
   */
  function getAllBreakPoints(element) {
      // FIX: only want <mo> not in 2-d elements -- grabbing all and trying to cleanup seems wasteful
      const allMos = Array.from(element.querySelectorAll('mo:not([linebreak="nobreak"])'));
      const linebreakMos = allMos.filter(mo => {
          do {
              mo = mo.parentElement;
          } while (mo.tagName === 'mrow' || mo.tagName === 'mstyle' || mo.tagName === 'mpadded'); // assumes mfenced has been polyfilled already
          return mo.tagName === 'math' || isInLineBreakTable(mo);
      });
      return linebreakMos.map(mo => expandToEmbellishedElement(mo));
  }
  const InvisibleFunctionApply = '\u2061';
  const PrecedenceTable = {
      '(': 0,
      ')': 0,
      '=': 10,
      '+': 30,
      '±': 30,
      '-': 30,
      '*': 40,
      '×': 40,
      InvisibleTimes: 40,
      InvisibleFunctionApply: 50
  };

  //FIX: the list of open chars needs to come from the spec
  const OpenList = [
      '(', '[', '{'
  ];

  //FIX: the list of close chars needs to come from the spec
  const CloseList = [
      ')', ']', '}'
  ];

  /**
   * 
   * @param {string} ch 
   * @returns number
   */
  function operatorPrecedence(ch) {
      // FIX: replace with real lookup
      const precedence = PrecedenceTable[ch];
      if (precedence === undefined) {
          return 40;      // FIX: not sure what value should be used
      }
      return precedence;
  }

  /**
   * 
   * @param {Element} el 
   * @returns {Element}
   */
  function getEmbellishedOperator(el) {
      if (el.tagName === 'mo') {
          return el;
      }

      let firstChild = el;
      while (EMBELLISHED_ELEMENT_NAMES.includes(firstChild.tagName)) {
          firstChild = firstChild.firstElementChild;
          if (!firstChild) {
              return el;
          }
      }
      return firstChild.tagName === 'mo' ? firstChild : el;
  }

  /**
   * An entry on the parser's element stack: an operator element, or an array
   * holding entries that have already been reduced (an operand).
   * @typedef {Element | ParseNode[]} ParseNode
   */

  /**
   *
   * @param {any[]} stack
   * @returns {any}
   */
  function top(stack) {
      return stack[stack.length - 1];
  }

  /**
   *
   * @param {ParseNode} elementStackEntry
   * @returns {boolean}
   */
  function isOperand(elementStackEntry) {
      return Array.isArray(elementStackEntry);
  }

  /**
   * 
   * @param {string} mo
   * @returns {boolean}
   */
  function isPrefix(mo) {
      // FIX: include prefix ops in this; might need to pass in whether char before is operand
      return OpenList.includes(mo);
  }

  /**
   * The "reduce" step of parsing.
   * @param {number[]} opStack
   * @param {ParseNode[]} elementStack
   * @param {number} childPrecedence
   * @returns {[number[], ParseNode[]]}

   */
  function parseReduce(opStack, elementStack, childPrecedence) {
      // FIX: really need to include prefix/postfix info
      let stackPrecedence = top(opStack);
      let previousStackPrecedence = stackPrecedence + 1;          // needs to start with different value
      while (childPrecedence < stackPrecedence) {                // stack never reaches length zero due to initial value
          let iPopTo = elementStack.length - 1;                  // we need to pop at least one element
          while (Array.isArray(elementStack[iPopTo])) {          // pop any "operands" (items already reduced to an "mrow") 
              iPopTo--;
          }
          // iPopTo now points to operator corresponding to top of opStack. Pop that from elementStack and any more operands
          iPopTo--;
          opStack.pop();
          while (Array.isArray(elementStack[iPopTo])) {          // pop any "operands" (items already reduced to an "mrow") 
              iPopTo--;
          }
          // iPopTo now points to the operator that should be on top of the elementStack
          const elementsPopped = elementStack.splice(iPopTo + 1);
          if (stackPrecedence === previousStackPrecedence &&                      // n-ary
              Array.isArray(top(elementsPopped))) {         // not first reduction
              const lastElement = elementsPopped.pop();
              elementStack.push(elementsPopped.concat(lastElement));
          } else {
              elementStack.push(elementsPopped);
          }
          previousStackPrecedence = stackPrecedence;
          stackPrecedence = top(opStack);
      }
      return [opStack, elementStack];
  }

  const InvisibleFunctionApplyMo = ( function() {
      const mo = document.createElementNS(MATHML_NS, 'mo');
      mo.textContent = InvisibleFunctionApply;
      return mo;
  });

  function addInvisibleFunctionApply(opStack, elementStack) {
      // reduce if need be, then push
      const childPrecedence = operatorPrecedence(InvisibleFunctionApply);
      [opStack, elementStack] = parseReduce(opStack, elementStack, childPrecedence);
      opStack.push(childPrecedence);
      elementStack.push(InvisibleFunctionApplyMo());
  }

  /**
   * @param {Element} treeRoot
   * @param {number[]} opStack
   * @param {ParseNode[]} elementStack
   * @returns {[number[], ParseNode[]]}
   */
  function buildParseTree(treeRoot, opStack, elementStack) {
      // Act like a operator precedence parser, where operator precedences are shifted on or "reduced" based on their precedence
      // Arrays are treated as operands/something already reduced.
      for (let i = 0; i < treeRoot.children.length; i++) {
          // FIX: might be adorned mrow, so just checking for <mo> is not enough
          const child = getEmbellishedOperator(treeRoot.children[i]);
          if (child.tagName === 'mo') {
              const childCh = child.textContent.trim();
              if (isOperand(top(elementStack)) && isPrefix(childCh)) {
                  // operand/operand -- need to add either invisible times or function apply, using function apply
                  addInvisibleFunctionApply(opStack, elementStack);
              }

              if (isPrefix(childCh)) {
                  opStack.push(0);
                  elementStack.push(child);        // push onto the last element (not the stack)
              } else if (CloseList.includes(childCh)) {
                  [opStack, elementStack] = parseReduce(opStack, elementStack, 0);
                  elementStack.push(child);
                  if (top(opStack) !== 0) {
                      console.log(`In linebreaking, parsing error with close char -- top of op stack is ${top(opStack)}`);
                  }
                  opStack.pop();

                  // FIX: need to figure out implicit mult/function call (function call pops more)
                  const elementsPopped = elementStack.splice(elementStack.length - 3);
                  elementStack.push(elementsPopped);
              } else {
                  // reduce if need be, then push
                  const childPrecedence = operatorPrecedence(childCh);
                  [opStack, elementStack] = parseReduce(opStack, elementStack, childPrecedence);
                  opStack.push(childPrecedence);
                  elementStack.push(child);
              }
          } else if (child.tagName === 'mrow' || child.tagName === 'mpadded' || child.tagName === 'mstyle') {
              [opStack, elementStack] = buildParseTree(child, opStack, elementStack);
          } else {
              if (isOperand(top(elementStack))) {
                  // operand/operand -- need to add either invisible times or function apply, using function apply
                  addInvisibleFunctionApply(opStack, elementStack);
              }
              elementStack.push([child]);       // treat as operand/reduced (hence push array)
          }
      }
      return [opStack, elementStack];
  }

  /**
   * Store nesting depth info for each 'mo' as an attr. Depth is based on depth in tree of arrays
   * @param {ParseNode[]} elementStack
   * @param {number} depth
   */
  function setDepthAttr(elementStack, depth) {
      elementStack.forEach(child => {
          if (Array.isArray(child)) {
              setDepthAttr(child, depth + 1);
          } else if (child.tagName === 'mo') {
              child.setAttribute(ELEMENT_DEPTH, depth.toString());
          }
      });
  }

  /**
   * Tries to determine if there is good mrow structure. If so returns true.
   * @param {Element} mrow
   * @returns {boolean}
   */
  function isMRowWellStructured(mrow) {
      if (mrow.childElementCount <= 3) {
          return true;
      }
      // only n-ary with same operator precedence and alternating operand/operator/operand are valid
      if (mrow.childElementCount % 2 === 0) {
          return false;
      }

      const precedence = operatorPrecedence(mrow.children[1].textContent.trim());
      for (let i = 0; i < mrow.childElementCount - 1; i += 2) {
          if (mrow.children[i].tagName === 'mo' ||
              mrow.children[i + 1].tagName !== 'mo' ||
              operatorPrecedence(mrow.children[i + 1].textContent.trim()) !== precedence) {
              return false;
          }
      }
      return true;
  }

  /**
   * Tries to determine if there is good mrow structure. If so returns true.
   * @param {Element} treeRoot
   * @returns {boolean}
   */
  function isWellStructured(treeRoot) {
      // True if there are 3 children or less because this is infix prefix or postfix, and also covers fences but should have just one child.
      // N-ary functions should alternate between operand/operator/operand and the operators all have the same precedence.
      //   this allows for +/-, multiple forms of times, or multiple relations to exist.
      // Especially for n-ary functions, we can't easily tell if this good structure or "luck".
      // We check up to three mrows and if all seem well structured, we say this is well structured.
      const mrows = /** @type {Element[]} */ (Array.from(treeRoot.querySelectorAll('mrow')));
      if (treeRoot.tagName === 'mrow' || treeRoot.tagName === 'math') { // could be 'math' with no mrows
          mrows.push(treeRoot);
      }
      switch (mrows.length) {
          case 0:
              return true;
          case 1:
              return isMRowWellStructured(mrows[0]);
          case 2:
              return isMRowWellStructured(mrows[0]) && isMRowWellStructured(mrows[1]);
          default:
              return isMRowWellStructured(mrows[0]) &&
                  isMRowWellStructured(mrows[Math.floor(mrows.length / 2)]) &&
                  isMRowWellStructured(mrows[mrows.length - 1]);
      }
  }


  /**
   * Store nesting depth info for each 'mo' as an attr. Depth is based on depth in tree
   * @param {Element} el
   * @param {number} depth
   */
  function setDepthAttrBasedOnOriginalTree(el, depth) {
      const embellishedOp = getEmbellishedOperator(el);
      if (embellishedOp.tagName === 'mo') {
          embellishedOp.setAttribute(ELEMENT_DEPTH, depth.toString());
          return;
      }
      if (el.tagName === 'mrow' || el.tagName === 'mstyle' || el.tagName === 'mpadded' || el.tagName === 'math') {
          for (let i = 0; i < el.childElementCount; i++) {
              setDepthAttrBasedOnOriginalTree(el.children[i], depth + (el.tagName === 'mrow' ? 1 : 0));
          }
      }
  }

  /**
   * Store nesting depth info for each 'mo' as an attr
   * @param {Element} linebreakRoot 
   */
  function addDepthInfo(linebreakRoot) {
      // This works in two passes:
      // 1. For each potential linebreak (include treeRoot), parse tree (array whose children are )
      // 2. Set the depth of the operators in the parse tree

      /** @type {Element[]} */
      let linebreakRoots = [];        // keep track of the things we have already linebroken
      const linebreakElements = Array.from(linebreakRoot.querySelectorAll('mo[linebreak="newline"]'));
      linebreakElements.push(linebreakRoot);                                // add non forced 
      // for each forced linebreak, add a new row to the table
      linebreakElements.forEach(mo => {
          const linebreakRoot = computeLineBreakRoot(mo);
          if (!linebreakRoots.includes(linebreakRoot)) {
              linebreakRoots.push(linebreakRoot);
              // if it looks to be well structured, don't second guess the structure (and save time)
              if (isWellStructured(linebreakRoot)) {
                  setDepthAttrBasedOnOriginalTree(linebreakRoot, 0);
              } else {
                  let [opStack, elementStack] = buildParseTree(linebreakRoot, [-1], [null]);         // '-1' guarantees stack never gets empty
                  if (elementStack.length != 2) {
                      [opStack, elementStack] = parseReduce(opStack, elementStack, -1);
                  }
                  const parseTree = elementStack[1];
                  if (Array.isArray(parseTree)) {     // a lone element has no operators below it to give a depth
                      setDepthAttr(parseTree, 0);
                  }
              }
          }
      });
  }

  /********* linebreaking penalty computation *******/
  /**
   * Used in penalty computation; 0 <= x <= max
   * @param {number} x 
   * @param {number} xMax
   * @returns {number}
   */
  function computeLineFillPenalty(x, xMax) {
      // ideal amount is not necessarily a full line.
      // squaring the distance away steepens the curve/penalty if you move too far away
      const penalty = (LINE_FILL_TARGET * xMax - x) / xMax;
      return penalty * penalty;		// always positive but less than one -- far away is much worse
  }

  /**
   * Used in penalty computation
   * @param {Element} mo
   * @returns {number}
   */
  function computeDepthPenalty(mo) {
      // Use an exponential decay for the penalty function: 1 - 1.1^-depth
      // That gives higher importance to depth changes closer to the root
      // Set up some initial values to avoid expensive computation
      const depthTable = [
          0.050000, 0.090909, 0.173554, 0.248685,
          0.316987, 0.379079, 0.435526, 0.486842,
          0.533493, 0.575902, 0.614457, 0.649506,
          0.681369, 0.710336, 0.736669, 0.760608
      ];

      if (!mo.hasAttribute(ELEMENT_DEPTH)) {
          console.log(`Linebreaking error: depth not set on ${mo.tagName} with content '${mo.textContent.trim()}'`);
      }
      let depth = parseInt(mo.getAttribute(ELEMENT_DEPTH));
      return depth >= depthTable.length ? 1 - 3.482066 / depth : depthTable[depth]; // always less than one
  }

  /**
   * Computes a penalty based on % line filled, depth in the syntax tree, and whether the user indicated a break here is good/bad
   * @param {Element} mo 
   * @param {number } x 
   * @param {number} xMax 
   * @returns {number}
   */
  function computePenalty(mo, x, xMax) {
      const penalty = DEPTH_PENALTY_TO_FILL_PENALTY_RATIO * computeDepthPenalty(mo) + computeLineFillPenalty(x, xMax);
      const linebreakAttrVal = getMathMLAttrValueAsString(mo, 'linebreak', 'auto');
      if (linebreakAttrVal === 'goodbreak') {
          return penalty / GOOD_PENALTY_SCALE_FACTOR;
      } else if (linebreakAttrVal === 'badbreak') {
          return BAD_PENALTY_SCALE_FACTOR * penalty;
      } else {            // 'nobreak' has already been filtered out
          return penalty;
      }
  }

  /**
   * Handles substitution of char if InvisibleTimes ('linebreakmultchar' mo attr)
   * The array is modified and the node replaced in the DOM
   * @param {Element[]} potentialBreaks
   * @param {number} index                           // index of char in  
   * @returns {Element}                              // the mo @index or it's replacement
   */
  function substituteCharIfNeeded(potentialBreaks, index) {
      const mo = potentialBreaks[index];
      if (mo.textContent.trim() === '\u2062' /* invisible times */) {
          const replaceChar = getMathMLAttrValueAsString(mo, 'linebreakmultchar', '\u2062');
          if (replaceChar !== '\u2062') {
              const replacementMO = newElement('mo');
              replacementMO.textContent = replaceChar;
              copyAttributes(replacementMO, mo);
              mo.replaceWith(replacementMO);
              potentialBreaks[index] = replacementMO;
              return replacementMO;
          }
      }
      return mo;
  }
  /**
   * The entry point to linebreaking
   * @param {Element} element             // <math> or <mtd> (if previously split due to manual linebreak)
   * @param {number} maxLineWidth
   */
  function linebreakLine(element, maxLineWidth) {
      // do we need to linebreak this element?
      //console.log(`    linebreakLine: full ${element.getAttribute(FULL_WIDTH)}, max ${maxLineWidth}`)
      if (parseFloat(element.getAttribute(FULL_WIDTH)) <= maxLineWidth) {
          return;
      }

      // collect up all the places (mo's) where the line can break
      const potentialBreaks = getAllBreakPoints(element);

      // Loop through all the potential break points looking for a good spot to break
      // This works by checking each potential break point until the current line is too wide
      // For each potential breakpoint, we compute a "penalty" for breaking there.
      // We keep track of the minimum penalty found for all the elements on the line.
      // After splitting the line, we start again with the next potential breakpoint and repeat the above.
      // The process stops when get to the last potential breakpoint

      // the leftSide can change as linebreaks cause reflow of ancestors
      //    'element' might center/right align mrow inside, so use child's position

      let lineBreakMO;                // the 'mo' used for linebreaking (might be changed if invisible times)
      /** @type {Element} */
      // @ts-ignore
      let lastRow = (element.tagName === 'mtd') ?
          element.parentElement :
          element.parentNode;
      // when a line is split, there are now two of them (actually rows in mtable); this is the last one
      let nLines = 0;                 // really only care if first line, but useful for debugging to know # of lines
      let iOperator = 1;              // start of each line (want at least one element on the first line)
      while (iOperator < potentialBreaks.length) {
          let iLine = iOperator;      // index into current line of breakpoints
          // the amount of room we have is reduced by the indentation if we break here.
          const firstMTD = element.tagName === 'mtd' ? lastRow.firstElementChild : lastRow.lastElementChild;
          const indentAttrs = JSON.parse(firstMTD.getAttribute(INDENT_ATTRS));
          const leftSide = indentAttrs.linebreakstyle === 'before' ?
              potentialBreaks[iOperator - 1].getBoundingClientRect().left :
              firstMTD.firstElementChild.getBoundingClientRect().left;
          const indentAmount = computeIndentAmount(
              potentialBreaks[iOperator - 1],   // where we broke
              firstMTD.getBoundingClientRect().left,
              indentAttrs);
          const lineBreakWidth = maxLineWidth - indentAmount;
          let minPenalty = 100000.0;  // in practice, the numbers don't get over 2
          let iMinPenalty = -1;

          // walk across the current line until it is full
          // keep track of the spot that gives the minimum penalty
          while (iLine < potentialBreaks.length) {
              // FIX: should check breakpoint === invisible times (\u2062) and if linebreakmultchar is not \u2062, include the width of the substitution
              const xRelativePosition = potentialBreaks[iLine].getBoundingClientRect().right - leftSide;
              if (xRelativePosition > lineBreakWidth) {
                  break;
              }
              const penalty = computePenalty(potentialBreaks[iLine], xRelativePosition, lineBreakWidth);
              if (penalty <= minPenalty) {
                  minPenalty = penalty;
                  iMinPenalty = iLine;
              }
              iLine++;
          }

          if (iMinPenalty === -1) {
              console.log(`Linebreaking error: no breakpoint found on line ${nLines + 1}`);
              iMinPenalty = iOperator;    // for count to advance
          }
          nLines++;
          iOperator = iMinPenalty + 1;                    // move on to next line

          if (iOperator < potentialBreaks.length) {
              // now that we have a break point, we need to split at that point
              // the creates two rows -- the first one is the line we just processed so we figure out the indentation
              // (there is a little bookkeeping also needed)
              lineBreakMO = substituteCharIfNeeded(potentialBreaks, iMinPenalty);
              lastRow = splitLine(potentialBreaks[iMinPenalty]);
              // only needs to be set once, but the value is needed to compute the indent amount as soon as we aren't on the first line
              lastRow.parentElement.setAttribute(MTABLE_LINEBREAKS_ATTR, maxLineWidth.toString());
              storeLineBreakAttrsOnMtd(lastRow.firstElementChild, lineBreakMO);

              const previousRow = lastRow.previousElementSibling;
              if (!previousRow.firstElementChild.hasAttribute(INDENT_ATTRS)) {
                  // created a new mtable -- the indent attrs were on the math element.
                  previousRow.firstElementChild.setAttribute(INDENT_ATTRS, element.getAttribute(INDENT_ATTRS));
              }
              indentLine(previousRow.firstElementChild);
          } else if (nLines === 1) {
              // shouldn't get here, but happens if entire expr fits on one line
              return;
          }

          // set value for start of next line
      }
      // all done with linebreaking -- indent the last row
      if (nLines > 0) {
          indentLine(lastRow.firstElementChild);
      }
      return;
  }


  /**
   * Linebreak/indent display math
   * There is no good target in core, so the following hack is used if linebreaking is needed:
   * 1. The custom element 'math-with-linebreaks' is created as the parent of 'math' if it isn't already there.
   * 2. A clone is made and added into the shadow DOM (avoids duplicate 'id' problems)
   * 3. A marked <mtable> is created at the appropriate point (typically a child of <math>) and each line of the math is a row in the table
   * 
   * On resize, we throw out the old shadow and start from fresh with a clone of the <math> element. 
   * 
   * Since most math doesn't need to be linebroken, we start with a quick check to see if there are forced linebreaks or if it is wide.
   * @param {HTMLElement} math 
   */

  /*
   * Note: this is not efficient code due to making changes to the live DOM -- tons of reflow potentially happens,
   *   although most reflow is probably limited in scope except for when a new line is added.
   * It would be useful to measure whether reflow is a majority of the time used for linebreaking.
   * An alternative would be to copy the left/right position of the potential break points to attrs on the corresponding clone's break points.
   * That covers the majority of what needs to be measured. The other cases are:
   *    - the left most child at the start of a line. That is either an operator (hence already marked) for linebreakstyle != 'right'
   *      or the child after an 'mo' for the other linebreak styles (after indenting, it can also be an mspace, but those should be ignored)
   *    - the left/right position of the created line -- that can be computed from the children at the edges when it is created
   *      this means siblings to both the left/right of a potential linebreak should get their left/right position stored
   * Using stored attrs offers a minor code simplification because the code doesn't need to query left/right as often because they don't change.
   * 
   * Another efficiency idea:
   * If we add parsing to get the correct depth of the <mo>s, that might be a little slow, especially for resizing.
   * The mrow structure is important for knowing the depth for indentation alignment and linebreak penalties, but if we add parsing,
   * the structure is not important. That means that we can avoid throwing out the shadow DOM 'math' and instead zip the lines back together.
   * The structure is ruined, but depth computations wouldn't need to be done again.
   */
  const SHADOW_ELEMENT_NAME = "math-with-linebreaks";

  /**
   * The main starting point
   * @param {Element} customElement        // <math> (likely inside a shadow DOM)
   * @param {number} maxLineWidth
   */
  function lineBreakDisplayMath(customElement, maxLineWidth) {
      maxLineWidth = Math.min(maxLineWidth, parseFloat(customElement.getAttribute(FULL_WIDTH)));
      const math = displayedMath(customElement);
      if (math.childElementCount > 1) {
          // add an mrow underneath 'math' -- having an mrow makes the rest of the code work more cleanly
          const mrow = newElement('mrow');
          while (math.firstElementChild) {
              mrow.appendChild(math.firstElementChild);
          }
          math.appendChild(mrow);
      }
      //console.log(`  lineBreakDisplayMath: full ${customElement.getAttribute(FULL_WIDTH)}, max ${maxLineWidth}`);

      shadowRoot.set(customElement.shadowRoot);

      splitIntoLinesAtForcedBreaks(math);

      // gather up all the parts with forced linebreaks (turned into an array because don't want them live (linebreaking augments them later)
      let linebreakGroups = Array.from(math.querySelectorAll(`mtable[${MTABLE_HAS_LINEBREAKS}]`));
      if (linebreakGroups.length > 0) {
          //console.log(`    ${linebreakGroups.length} forced linebreaks`);
          linebreakGroups.forEach(table => {
              table.setAttribute(MTABLE_LINEBREAKS_ATTR, maxLineWidth.toString());
              const lines = Array.from(table.children);     // don't want a live collection -- messes up with linebreaks adding rows
              lines.forEach(line => {
                  const mtd = line.firstElementChild;
                  indentLine(mtd);
                  if (mtd.firstElementChild.getBoundingClientRect().right - mtd.getBoundingClientRect().left > maxLineWidth) {
                      // the line may still be too long and need to be broken
                      linebreakLine(mtd, maxLineWidth);
                  }
              });
          });
      } else if (parseInt(customElement.getAttribute(FULL_WIDTH)) >= maxLineWidth) {
          // no forced breaks, but still need to check for auto breaks
          // they may create some breaks (mtable), and those breaks need indenting
          math.setAttribute(INDENT_ATTRS, JSON.stringify(computeIndentAttrObject(math, 'first')));
          linebreakLine(math, maxLineWidth);
      }
  }
  // the width before linebreaking *not* taking into account forced linebreaks (set on original math element)
  const FULL_WIDTH = 'data-full-width';

  // the width to use for linebreaking (set on shadow host)
  const LINE_BREAK_WIDTH = 'data-linebreak-width';

  /**
   * 
   * @param {Element} customElement 
   * @param {Element} math 
   */
  /**
   * The shadow root shows a clone. The light-DOM math is slotted and clipped so it
   * stays in the accessibility tree: MathCAT reads that node's MathML, and does not
   * enter a shadow root. The clone is aria-hidden so NVDA does not speak it instead.
   * @param {ShadowRoot} shadowRoot
   */
  function addAccessibleSourceSlot(shadowRoot) {
      const style = document.createElement('style');
      style.textContent = `
        slot.math-a11y-source {
            display: block;
            position: absolute;
            width: 1px;
            height: 1px;
            padding: 0;
            margin: -1px;
            overflow: hidden;
            clip: rect(0, 0, 0, 0);
            white-space: nowrap;
            border: 0;
        }
    `;
      shadowRoot.appendChild(style);
      const slot = document.createElement('slot');
      slot.className = 'math-a11y-source';
      shadowRoot.appendChild(slot);
  }

  /**
   * Direct child of the shadow root that is drawn. Not the slotted source math.
   * @param {Element} customElement
   * @returns {Element}
   */
  function displayedMath(customElement) {
      const children = customElement.shadowRoot.children;
      for (let i = children.length - 1; i >= 0; i--) {
          if (children[i].localName === 'math') return children[i];
      }
      return customElement.shadowRoot.lastElementChild;
  }

  /**
   * @param {Element} mathClone
   */
  function hideCloneFromAT(mathClone) {
      mathClone.setAttribute('aria-hidden', 'true');
  }

  function setShadowRootContents(customElement, math) {
      /** @type {HTMLElement} */
      // @ts-ignore
      const mathClone = cloneElementWithShadowRoot(math);
      hideCloneFromAT(mathClone);
      customElement.shadowRoot.appendChild(mathClone);
      // keep track of the width before linebreaking
      let fullWidth = mathClone.lastElementChild.getBoundingClientRect().right - mathClone.firstElementChild.getBoundingClientRect().left;
      if (mathClone.hasAttribute('maxwidth')) {
          fullWidth = Math.min(fullWidth, convertToPx(mathClone, mathClone.getAttribute('maxwidth')));
      }
      customElement.setAttribute(FULL_WIDTH, fullWidth.toString());
      lineBreakDisplayMath(customElement, fullWidth);
      customElement.setAttribute(LINE_BREAK_WIDTH, (2 * fullWidth).toString());

      //console.log(`Set... y: ${customElement.getBoundingClientRect().y}; FULL_WIDTH: ${customElement.getAttribute(FULL_WIDTH)}`)
  }

  function addCustomElement(math) {
      // only handle display math -- inline math requires being able to have a reflow observer, and that doesn't exist
      // even if the display math fit on the current line, if the width shrinks, it might not fit.
      //   we add the custom element with the resize observer so we can tell when that happens.
      const computedStyle = getComputedStyle(math).getPropertyValue('display');
      const displayValue = math.hasAttribute('display') ? math.getAttribute('display') : 'inline';
      if (computedStyle === 'inline' || displayValue === 'inline') {
          return null;
      }

      // The shadow clone is static: event listeners are not copied, and a nested
      // shadow root (elementary math) is easy to lose. Leave these trees live.
      if (math.querySelector('maction, mstack, mlongdiv')) {
          return null;
      }

      if (math.tagName.toLowerCase() === SHADOW_ELEMENT_NAME) {
          return math;        // already is a custom element
      } else if (math.parentElement.tagName.toLowerCase() === SHADOW_ELEMENT_NAME) {
          return math;        // already inside a custom element
      } else {
          //console.log(`addCustomElement... math width ${math.getBoundingClientRect().width}`);
          const mathParent = math.parentElement;
          const nextSibling = math.nextElementSibling;
          const shadowHost = document.createElement(SHADOW_ELEMENT_NAME);
          shadowHost.appendChild(math);
          mathParent.insertBefore(shadowHost, nextSibling);
          addDepthInfo(math);
          setShadowRootContents(shadowHost, math);
          return null;
      }
  }

  _MathTransforms.add('math', addCustomElement);

  // @ts-ignore
  const resizeObserver = new ResizeObserver(entries => {
      for (let entry of entries) {
          if (entry.target.tagName.toLowerCase() === SHADOW_ELEMENT_NAME) {
              const customElement = entry.target;
              //console.log(`In resize...entry width: ${entry.contentRect.width}; prev width: ${customElement.getAttribute(LINE_BREAK_WIDTH)}; \
              //            FULL ${customElement.getAttribute(FULL_WIDTH)}; $y: ${customElement.getBoundingClientRect().y}`);
              if (entry.contentRect.width < parseInt(customElement.getAttribute(FULL_WIDTH))) {  // room to break is less than full width
                  const mathClone = cloneElementWithShadowRoot(customElement.firstElementChild);
                  hideCloneFromAT(mathClone);
                  displayedMath(customElement).replaceWith(mathClone);
                  customElement.setAttribute(LINE_BREAK_WIDTH, entry.contentRect.width.toString());
                  //console.log("   linebreaking...")
                  lineBreakDisplayMath(customElement, entry.contentRect.width);
              } else if (!customElement.hasAttribute(LINE_BREAK_WIDTH) ||
                  parseInt(customElement.getAttribute(LINE_BREAK_WIDTH)) <= parseInt(customElement.getAttribute(FULL_WIDTH))) {
                  // enough room for line but previous one was linebroken -- don't linebreak
                  const mathClone = cloneElementWithShadowRoot(customElement.firstElementChild);
                  hideCloneFromAT(mathClone);
                  displayedMath(customElement).replaceWith(mathClone);
                  customElement.setAttribute(LINE_BREAK_WIDTH, (2 * entry.contentRect.width).toString()); // 2*width to make sure no linebreaking
                  lineBreakDisplayMath(customElement, 2 * entry.contentRect.width);
              }
              // else enough room and wasn't linebroken
          }
      }
  });

  // define the custom element in case someone wants to use it directly -- it should have only 'math' as its child
  customElements.define(SHADOW_ELEMENT_NAME, class extends HTMLElement {
      constructor() {
          super();

          const shadowRoot = this.attachShadow({ mode: 'open' });
          shadowRoot.appendChild(_MathTransforms.getCSSStyleSheet());
          addAccessibleSourceSlot(shadowRoot);
          const math = this.firstElementChild;
          //console.log(`in constructor...math width ${math ? math.getBoundingClientRect().width : 'set elsewhere'}`);
          if (math) {
              // SHADOW_ELEMENT_NAME is in doc as opposed to being wrapped around 'math' programmatically 
              addDepthInfo(math);
              setShadowRootContents(this, math);
          }
          resizeObserver.observe(this);
      }
  });

  {
      let UAStyle = document.createElement('style');
      UAStyle.innerHTML = `
           math-with-linebreaks {
                display: block;
                position: relative;
            }
    `;
      document.head.insertBefore(UAStyle, document.head.firstElementChild);
  }

  /***
   * Make href work on all MathML elements by adding click, mouseover,
   * and mouseout events
  ***/
  /* -*- Mode: Java; tab-width: 4; indent-tabs-mode:nil; c-basic-offset: 4 -*- */
  /* vim: set ts=4 et sw=4 tw=80: */
  /* See the file ../LICENSE.txt for the LICENSE of this file. */



  /**
   * @param {MathMLElement} el 
   */
  const transformHref = (el) => {
      if (el.namespaceURI == MATHML_NS) {
      el.style.cursor="pointer";
      el.tabIndex=0;
      el.setAttribute("role","link");
      el.addEventListener("click", (event) => {
              document.location=event.currentTarget.getAttribute("href");
          });
      el.addEventListener("keydown", (event) => {
          if(event.key=="Enter") document.location=event.currentTarget.getAttribute("href");
          });
      el.addEventListener("mouseover", (event) => {
              event.currentTarget.style.textDecoration="solid underline";
          });
      el.addEventListener("mouseout", (event) => {
              event.currentTarget.style.textDecoration="";
          });
     }
      return el;
  };


   _MathTransforms.add('math *[href]', transformHref);

  // @ts-check
  /* See the file ./LICENSE.txt for the LICENSE of this file. */

  const mathmlPolyfillsLoad = function() {
    // A page sets window.doNotRunTransformsOnPageLoad = true (before loading this) to call
    // transform() itself instead.
    if (!(/** @type {any} */ (window).doNotRunTransformsOnPageLoad)) {
      console.log("Running MathML polyfills.");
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
  };
  if (document.readyState === "loading") {
    window.addEventListener('DOMContentLoaded', mathmlPolyfillsLoad);
  } else {
    mathmlPolyfillsLoad();
  }

  exports._MathTransforms = _MathTransforms;
  exports.default = _MathTransforms;

  Object.defineProperty(exports, '__esModule', { value: true });

  return exports;

})({});
