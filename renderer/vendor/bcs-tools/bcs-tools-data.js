// The Blackcore Supply free tools, for the "More tools from Blackcore Supply" panel.
// Adding a tool is one entry here. status: 'live' or 'soon'. Icons are the Designer's small marks
// (brand/tools-2026-12-01/<tool>/<tool>-mark-small-on-dark.svg), inlined so the panel works offline
// and inside single-file builds. SVG ids are prefixed so two copies on one page never clash.
// Shared source: software/shared/bcs-tools/. Copies in each tool are refreshed by sync.js.

export const BCS_TOOLS_BASE_URL = 'https://blackcoresupply.com/downloads/';

/** The Blackcore mark in two halves, so the panel can open it like a lid. */
export const BCS_MARK_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-40 -60 480 520" aria-hidden="true" focusable="false">'
  + '<path class="bcs-tools__mark-top" fill="#F2F2F0" d="M0 160V68A68 68 0 0 1 68 0H332A68 68 0 0 1 400 68V160Z"/>'
  + '<path class="bcs-tools__mark-bottom" fill="#F2F2F0" d="M0 240H400V332A68 68 0 0 1 332 400H68A68 68 0 0 1 0 332Z"/></svg>';

export const BCS_TOOLS = [
  {
    id: 'inkdial', name: 'Inkdial', status: 'live',
    pitch: 'Free colour test sheets for your home printer.',
    icon: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 512.0 512.0\"><path d=\"M103.26 408.74A216 216 0 0 1 76.40 136.00\" fill=\"none\" stroke=\"#29C1F5\" stroke-width=\"44\" stroke-linecap=\"round\"/><path d=\"M103.26 103.26A216 216 0 0 1 408.74 103.26\" fill=\"none\" stroke=\"#FF3DA5\" stroke-width=\"44\" stroke-linecap=\"round\"/><path d=\"M435.60 136.00A216 216 0 0 1 408.74 408.74\" fill=\"none\" stroke=\"#FFD400\" stroke-width=\"44\" stroke-linecap=\"round\"/><path d=\"M256.00 78.00L340.40 195.24A104 104 0 1 1 171.60 195.24Z\" fill=\"#F2F2F0\" transform=\"rotate(33.750 256 256)\"/></svg>",
  },
  {
    id: 'uv-texture-studio', name: 'UV Texture Studio', status: 'soon',
    pitch: 'Spot gloss and raised texture files for UV-printed cards.',
    icon: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 512.0 512.0\"><rect x=\"168\" y=\"96\" width=\"176\" height=\"40\" rx=\"20\" fill=\"#F2F2F0\"/><line x1=\"224.5\" y1=\"150\" x2=\"186.0\" y2=\"192\" stroke=\"#8A5CFF\" stroke-width=\"30\" stroke-linecap=\"round\"/><line x1=\"287.5\" y1=\"150\" x2=\"326.0\" y2=\"192\" stroke=\"#8A5CFF\" stroke-width=\"30\" stroke-linecap=\"round\"/><path d=\"M92 352L92.0 352.0L100.2 332.0L108.4 318.5L116.6 306.1L124.8 295.1L133.0 285.8L141.2 278.9L149.4 274.6L157.6 273.3L165.8 274.9L174.0 279.2L182.2 285.8L190.4 294.2L198.6 303.6L206.8 313.3L215.0 322.4L223.2 330.3L231.4 336.1L239.6 339.5L247.8 340.1L256.0 337.8L264.2 332.8L272.4 325.4L280.6 316.1L288.8 305.6L297.0 294.8L305.2 284.4L313.4 275.2L321.6 267.9L329.8 263.1L338.0 261.1L346.2 262.2L354.4 266.2L362.6 272.9L370.8 281.9L379.0 292.6L387.2 304.2L395.4 316.1L403.6 327.7L411.8 338.6L420.0 352.0L420 352Z\" fill=\"#5B2DD9\"/><path d=\"M92 352L92.0 352.0L100.2 335.3L108.4 326.4L116.6 319.8L124.8 315.3L133.0 312.9L141.2 312.5L149.4 313.8L157.6 316.8L165.8 321.0L174.0 326.0L182.2 331.2L190.4 336.1L198.6 340.2L206.8 343.1L215.0 344.5L223.2 344.0L231.4 341.7L239.6 337.6L247.8 331.9L256.0 325.0L264.2 317.3L272.4 309.4L280.6 301.7L288.8 294.9L297.0 289.3L305.2 285.5L313.4 283.5L321.6 283.7L329.8 285.9L338.0 290.0L346.2 295.8L354.4 302.8L362.6 310.5L370.8 318.5L379.0 326.4L387.2 333.5L395.4 339.7L403.6 344.7L411.8 348.5L420.0 352.0L420 352Z\" fill=\"#8A5CFF\"/><path d=\"M92 352L92.0 352.0L100.2 344.1L108.4 341.1L116.6 339.6L124.8 339.4L133.0 340.0L141.2 341.3L149.4 343.0L157.6 344.9L165.8 346.5L174.0 347.8L182.2 348.5L190.4 348.4L198.6 347.4L206.8 345.5L215.0 342.7L223.2 339.2L231.4 335.2L239.6 330.9L247.8 326.6L256.0 322.5L264.2 319.0L272.4 316.2L280.6 314.3L288.8 313.5L297.0 313.9L305.2 315.3L313.4 317.7L321.6 321.0L329.8 324.8L338.0 329.0L346.2 333.3L354.4 337.5L362.6 341.3L370.8 344.5L379.0 347.0L387.2 348.9L395.4 350.0L403.6 350.7L411.8 351.1L420.0 352.0L420 352Z\" fill=\"#C2A6FF\"/><rect x=\"76\" y=\"352\" width=\"360\" height=\"56\" rx=\"14\" fill=\"#F2F2F0\"/></svg>",
  },
  {
    id: 'stamp-n-ship', name: 'Stamp\u2019n\u2019ship', status: 'soon',
    pitch: 'Your bought stamps and buyer addresses on envelopes, ready to post.',
    icon: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 512.0 512.0\"><defs><mask id=\"bcs-tools-sns-estds\" maskUnits=\"userSpaceOnUse\" x=\"0\" y=\"0\" width=\"512\" height=\"512\"><rect x=\"40\" y=\"186\" width=\"400\" height=\"296\" rx=\"26\" fill=\"#fff\"/><rect x=\"256\" y=\"8\" width=\"264\" height=\"264\" rx=\"10\" fill=\"#000\"/></mask><mask id=\"bcs-tools-sns-sstds\" maskUnits=\"userSpaceOnUse\" x=\"0\" y=\"0\" width=\"512\" height=\"512\"><rect x=\"284\" y=\"36\" width=\"208\" height=\"208\" rx=\"3\" fill=\"#fff\"/><circle cx=\"310.0\" cy=\"36.0\" r=\"16\" fill=\"#000\"/><circle cx=\"310.0\" cy=\"244.0\" r=\"16\" fill=\"#000\"/><circle cx=\"362.0\" cy=\"36.0\" r=\"16\" fill=\"#000\"/><circle cx=\"362.0\" cy=\"244.0\" r=\"16\" fill=\"#000\"/><circle cx=\"414.0\" cy=\"36.0\" r=\"16\" fill=\"#000\"/><circle cx=\"414.0\" cy=\"244.0\" r=\"16\" fill=\"#000\"/><circle cx=\"466.0\" cy=\"36.0\" r=\"16\" fill=\"#000\"/><circle cx=\"466.0\" cy=\"244.0\" r=\"16\" fill=\"#000\"/><circle cx=\"284.0\" cy=\"62.0\" r=\"16\" fill=\"#000\"/><circle cx=\"492.0\" cy=\"62.0\" r=\"16\" fill=\"#000\"/><circle cx=\"284.0\" cy=\"114.0\" r=\"16\" fill=\"#000\"/><circle cx=\"492.0\" cy=\"114.0\" r=\"16\" fill=\"#000\"/><circle cx=\"284.0\" cy=\"166.0\" r=\"16\" fill=\"#000\"/><circle cx=\"492.0\" cy=\"166.0\" r=\"16\" fill=\"#000\"/><circle cx=\"284.0\" cy=\"218.0\" r=\"16\" fill=\"#000\"/><circle cx=\"492.0\" cy=\"218.0\" r=\"16\" fill=\"#000\"/><rect x=\"284\" y=\"119.2\" width=\"208\" height=\"41.6\" fill=\"#000\"/></mask></defs><rect width=\"512\" height=\"512\" fill=\"#F2F2F0\" mask=\"url(#bcs-tools-sns-estds)\"/><rect width=\"512\" height=\"512\" fill=\"#4466FF\" mask=\"url(#bcs-tools-sns-sstds)\"/></svg>",
  },
  {
    id: 'e1-calibration', name: 'E1 calibration sheets', status: 'live',
    pitch: 'Free camera calibration sheets for the eufyMake E1.',
    icon: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 512 512\"><rect x=\"96\" y=\"40\" width=\"320\" height=\"432\" rx=\"26\" fill=\"#F2F2F0\"/><rect x=\"144\" y=\"104\" width=\"224\" height=\"232\" rx=\"6\" fill=\"#0A0A0C\"/><path d=\"M144 104h56M144 104v56M368 104h-56M368 104v56M144 336h56M144 336v-56M368 336h-56M368 336v-56\" stroke=\"#29C1F5\" stroke-width=\"18\" stroke-linecap=\"round\" fill=\"none\"/><rect x=\"144\" y=\"384\" width=\"160\" height=\"28\" rx=\"6\" fill=\"#0A0A0C\"/></svg>",
  },
];
