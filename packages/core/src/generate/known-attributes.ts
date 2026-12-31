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
