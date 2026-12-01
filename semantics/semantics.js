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

import { _MathTransforms, MATHML_NS } from '../common/math-transforms.js';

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
