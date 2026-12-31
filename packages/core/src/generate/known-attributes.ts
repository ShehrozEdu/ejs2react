// The attributes React's types know, per element (from @types/react 19).
// Any other one (`<a searchdata="…">`) works in React, but TypeScript only
// takes it through a spread: `<a {...{ searchdata: "…" }}>`.

const list = (names: string): ReadonlySet<string> => new Set(names.split(" "));

/** On every HTML element. */
const EVERYWHERE = list(
  "about accessKey autoCapitalize autoCorrect autoFocus autoSave className color content contentEditable contextMenu datatype defaultChecked defaultValue dir draggable enterKeyHint exportparts hidden id inert inlist inputMode is itemID itemProp itemRef itemScope itemType lang nonce part popover popoverTarget popoverTargetAction prefix property radioGroup rel resource results rev role security slot spellCheck style tabIndex title translate typeof unselectable vocab",
);

const MEDIA =
  "autoPlay controls controlsList crossOrigin loop mediaGroup muted playsInline preload src";
const SUBMITS =
  "disabled form formAction formEncType formMethod formNoValidate formTarget name type value";
const CELL = "abbr align colSpan headers rowSpan scope";

/** On one element, besides those. */
const PER_ELEMENT: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  Object.entries({
    a: "download href hrefLang media ping referrerPolicy target type",
    area: "alt coords download href hrefLang media referrerPolicy shape target",
    audio: MEDIA,
    base: "href target",
    blockquote: "cite",
    button: SUBMITS,
    canvas: "height width",
    col: "span width",
    colgroup: "span",
    data: "value",
    del: "cite dateTime",
    details: "name open",
    dialog: "closedby open",
    embed: "height src type width",
    fieldset: "disabled form name",
    form: "acceptCharset action autoComplete encType method name noValidate target",
    html: "manifest",
    iframe:
      "allow allowFullScreen allowTransparency frameBorder height loading marginHeight marginWidth name referrerPolicy sandbox scrolling seamless src srcDoc width",
    img: "alt crossOrigin decoding fetchPriority height loading referrerPolicy sizes src srcSet useMap width",
    input: `${SUBMITS} accept alt autoComplete capture checked height list max maxLength min minLength multiple pattern placeholder readOnly required size src step webkitdirectory width`,
    ins: "cite dateTime",
    label: "form htmlFor",
    li: "value",
    link: "as blocking charSet crossOrigin fetchPriority href hrefLang imageSizes imageSrcSet integrity media precedence referrerPolicy sizes type",
    map: "name",
    menu: "type",
    meta: "charSet httpEquiv media name",
    meter: "form high low max min optimum value",
    object: "classID data form height name type useMap width wmode",
    ol: "reversed start type",
    optgroup: "disabled label",
    option: "disabled label selected value",
    output: "form htmlFor name",
    param: "name value",
    progress: "max value",
    q: "cite",
    script:
      "async blocking charSet crossOrigin defer fetchPriority integrity noModule referrerPolicy src type",
    select: "autoComplete disabled form multiple name required size value",
    slot: "name",
    source: "height media sizes src srcSet type width",
    style: "blocking href media precedence scoped type",
    table:
      "align bgcolor border cellPadding cellSpacing frame rules summary width",
    td: `${CELL} height valign width`,
    textarea:
      "autoComplete cols dirName disabled form maxLength minLength name placeholder readOnly required rows value wrap",
    th: CELL,
    time: "dateTime",
    track: "default kind label src srcLang",
    video: `${MEDIA} disablePictureInPicture disableRemotePlayback height poster width`,
  }).map(([tag, names]) => [tag, list(names)]),
);

/** Can `prop` be written as `<tag prop=…>` in TSX? */
export function isTypedAttribute(tag: string, prop: string): boolean {
  // TypeScript lets any name with a hyphen through (data-*, aria-*)
  return (
    prop.includes("-") ||
    EVERYWHERE.has(prop) ||
    (PER_ELEMENT.get(tag)?.has(prop) ?? false)
  );
}

/** On every element inside <svg>. */
const SVG = list(
  "className color height id lang max media method min name nonce part slot style target type width role tabIndex crossOrigin accentHeight accumulate additive alignmentBaseline allowReorder alphabetic amplitude arabicForm ascent attributeName attributeType autoReverse azimuth baseFrequency baselineShift baseProfile bbox begin bias by calcMode capHeight clip clipPath clipPathUnits clipRule colorInterpolation colorInterpolationFilters colorProfile colorRendering contentScriptType contentStyleType cursor cx cy d decelerate descent diffuseConstant direction display divisor dominantBaseline dur dx dy edgeMode elevation enableBackground end exponent externalResourcesRequired fill fillOpacity fillRule filter filterRes filterUnits floodColor floodOpacity focusable fontFamily fontSize fontSizeAdjust fontStretch fontStyle fontVariant fontWeight format fr from fx fy glyphName glyphOrientationHorizontal glyphOrientationVertical glyphRef gradientTransform gradientUnits hanging horizAdvX horizOriginX href ideographic imageRendering in intercept k kernelMatrix kernelUnitLength kerning keyPoints keySplines keyTimes lengthAdjust letterSpacing lightingColor limitingConeAngle local markerEnd markerHeight markerMid markerStart markerUnits markerWidth mask maskContentUnits maskUnits mathematical mode numOctaves offset opacity operator order orient orientation origin overflow overlinePosition overlineThickness paintOrder path pathLength patternContentUnits patternTransform patternUnits pointerEvents points pointsAtX pointsAtY pointsAtZ preserveAlpha preserveAspectRatio primitiveUnits r radius refX refY renderingIntent repeatCount repeatDur requiredExtensions requiredFeatures restart result rotate rx ry scale seed shapeRendering slope spacing specularConstant specularExponent speed spreadMethod startOffset stdDeviation stemh stemv stitchTiles stopColor stopOpacity strikethroughPosition strikethroughThickness string stroke strokeDasharray strokeDashoffset strokeLinecap strokeLinejoin strokeMiterlimit strokeOpacity strokeWidth surfaceScale systemLanguage tableValues targetX targetY textAnchor textDecoration textLength textRendering to transform underlinePosition underlineThickness unicode unicodeBidi unicodeRange unitsPerEm vAlphabetic values vectorEffect version vertAdvY vertOriginX vertOriginY vHanging vIdeographic viewBox viewTarget visibility vMathematical widths wordSpacing writingMode x xChannelSelector xHeight xlinkActuate xlinkArcrole xlinkHref xlinkRole xlinkShow xlinkTitle xlinkType xmlBase xmlLang xmlns xmlnsXlink xmlSpace y yChannelSelector z zoomAndPan",
);

/** The same inside an <svg>, where React has one list for every element. */
export function isTypedSvgAttribute(prop: string): boolean {
  return prop.includes("-") || SVG.has(prop);
}

/** The names an HTML parser gives capitals inside <svg>, however written. */
const SVG_CASE: ReadonlyMap<string, string> = new Map(
  [
    ...list(
      "attributeName attributeType baseFrequency baseProfile calcMode clipPathUnits diffuseConstant edgeMode filterUnits glyphRef gradientTransform gradientUnits kernelMatrix kernelUnitLength keyPoints keySplines keyTimes lengthAdjust limitingConeAngle markerHeight markerUnits markerWidth maskContentUnits maskUnits numOctaves pathLength patternContentUnits patternTransform patternUnits pointsAtX pointsAtY pointsAtZ preserveAlpha preserveAspectRatio primitiveUnits refX refY repeatCount repeatDur requiredExtensions requiredFeatures specularConstant specularExponent spreadMethod startOffset stdDeviation stitchTiles surfaceScale systemLanguage tableValues targetX targetY textLength viewBox viewTarget xChannelSelector yChannelSelector zoomAndPan",
    ),
  ].map((name) => [name.toLowerCase(), name]),
);

/**
 * An attribute of an SVG element as the browser reads it: `viewbox` is
 * `viewBox`, and `strokeWidth` is `strokewidth`, which means nothing.
 * React writes a name as it's given, so it must be right in the code.
 */
export function svgName(name: string): string {
  const lower = name.toLowerCase();
  return SVG_CASE.get(lower) ?? lower;
}
