// The Blackcore Supply free tools, for the "More tools from Blackcore Supply" panel.
// Adding a tool is one entry here. status: 'live' or 'soon'. name and pitch: a string, or one per language { en, fr, de }. Icons are the Designer's small marks
// (brand/tools-2026-12-01/<tool>/<tool>-mark-small-on-dark.svg), inlined so the panel works offline
// and inside single-file builds. SVG ids are prefixed so two copies on one page never clash.
// Shared source: software/shared/bcs-tools/. Copies in each tool are refreshed by sync.js.

export const BCS_TOOLS_BASE_URL = 'https://blackcoresupply.com/downloads/';
/** The downloads hub per language (same tile anchors in each, Frontend build 15). */
export const BCS_TOOLS_BASE_URLS = {
  en: BCS_TOOLS_BASE_URL,
  fr: 'https://blackcoresupply.com/fr/downloads/',
  de: 'https://blackcoresupply.com/de/downloads/',
};

/** The Blackcore mark in two halves, so the panel can open it like a lid. */
export const BCS_MARK_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-40 -60 480 520" aria-hidden="true" focusable="false">'
  + '<path class="bcs-tools__mark-top" fill="#F2F2F0" d="M0 160V68A68 68 0 0 1 68 0H332A68 68 0 0 1 400 68V160Z"/>'
  + '<path class="bcs-tools__mark-bottom" fill="#F2F2F0" d="M0 240H400V332A68 68 0 0 1 332 400H68A68 68 0 0 1 0 332Z"/></svg>';

/** The panel's fixed words per language (copy/bcs-tools-panel-2026-12-02.md, Legal YES 2 Dec). */
export const BCS_TOOLS_LABELS = {
  en: { toggle: 'More tools from Blackcore Supply', soon: 'Coming soon', list: 'Free tools from Blackcore Supply', note: 'Not affiliated with eufyMake or Anker.' },
  fr: { toggle: 'Autres outils de Blackcore Supply', soon: 'Bientôt', list: 'Outils gratuits de Blackcore Supply', note: 'Sans lien avec eufyMake ni Anker.' },
  de: { toggle: 'Weitere Tools von Blackcore Supply', soon: 'Demnächst', list: 'Kostenlose Tools von Blackcore Supply', note: 'Nicht mit eufyMake oder Anker verbunden.' },
};

// Legal's condition (2 Dec): every tool listed ships free, with no email gate. If one ships paid or
// gated, its row and the "Free tools" label change that day.
export const BCS_TOOLS = [
  {
    id: 'inkdial', name: 'Inkdial', status: 'live',
    pitch: {
      en: '117 colour versions of your card on one A4 sheet.',
      fr: '117 versions couleur de votre carte sur une feuille A4.',
      de: '117 Farbvarianten Ihrer Karte auf einem A4-Blatt.',
    },
    icon: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 512.0 512.0\"><path d=\"M103.26 408.74A216 216 0 0 1 76.40 136.00\" fill=\"none\" stroke=\"#29C1F5\" stroke-width=\"44\" stroke-linecap=\"round\"/><path d=\"M103.26 103.26A216 216 0 0 1 408.74 103.26\" fill=\"none\" stroke=\"#FF3DA5\" stroke-width=\"44\" stroke-linecap=\"round\"/><path d=\"M435.60 136.00A216 216 0 0 1 408.74 408.74\" fill=\"none\" stroke=\"#FFD400\" stroke-width=\"44\" stroke-linecap=\"round\"/><path d=\"M256.00 78.00L340.40 195.24A104 104 0 1 1 171.60 195.24Z\" fill=\"#F2F2F0\" transform=\"rotate(33.750 256 256)\"/></svg>",
  },
  {
    id: 'uv-texture-studio', name: 'UV Texture Studio', status: 'live',  // free download live 5 Dec
    pitch: {
      en: 'Texture and gloss layers for UV printing, built for the eufyMake E1.',
      fr: "Calques de texture et de vernis pour l'impression UV, conçus pour l'eufyMake E1.",
      de: 'Textur- und Glanzebenen für den UV-Druck, gebaut für den eufyMake E1.',
    },
    icon: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 512.0 512.0\"><rect x=\"168\" y=\"96\" width=\"176\" height=\"40\" rx=\"20\" fill=\"#F2F2F0\"/><line x1=\"224.5\" y1=\"150\" x2=\"186.0\" y2=\"192\" stroke=\"#8A5CFF\" stroke-width=\"30\" stroke-linecap=\"round\"/><line x1=\"287.5\" y1=\"150\" x2=\"326.0\" y2=\"192\" stroke=\"#8A5CFF\" stroke-width=\"30\" stroke-linecap=\"round\"/><path d=\"M92 352L92.0 352.0L100.2 332.0L108.4 318.5L116.6 306.1L124.8 295.1L133.0 285.8L141.2 278.9L149.4 274.6L157.6 273.3L165.8 274.9L174.0 279.2L182.2 285.8L190.4 294.2L198.6 303.6L206.8 313.3L215.0 322.4L223.2 330.3L231.4 336.1L239.6 339.5L247.8 340.1L256.0 337.8L264.2 332.8L272.4 325.4L280.6 316.1L288.8 305.6L297.0 294.8L305.2 284.4L313.4 275.2L321.6 267.9L329.8 263.1L338.0 261.1L346.2 262.2L354.4 266.2L362.6 272.9L370.8 281.9L379.0 292.6L387.2 304.2L395.4 316.1L403.6 327.7L411.8 338.6L420.0 352.0L420 352Z\" fill=\"#5B2DD9\"/><path d=\"M92 352L92.0 352.0L100.2 335.3L108.4 326.4L116.6 319.8L124.8 315.3L133.0 312.9L141.2 312.5L149.4 313.8L157.6 316.8L165.8 321.0L174.0 326.0L182.2 331.2L190.4 336.1L198.6 340.2L206.8 343.1L215.0 344.5L223.2 344.0L231.4 341.7L239.6 337.6L247.8 331.9L256.0 325.0L264.2 317.3L272.4 309.4L280.6 301.7L288.8 294.9L297.0 289.3L305.2 285.5L313.4 283.5L321.6 283.7L329.8 285.9L338.0 290.0L346.2 295.8L354.4 302.8L362.6 310.5L370.8 318.5L379.0 326.4L387.2 333.5L395.4 339.7L403.6 344.7L411.8 348.5L420.0 352.0L420 352Z\" fill=\"#8A5CFF\"/><path d=\"M92 352L92.0 352.0L100.2 344.1L108.4 341.1L116.6 339.6L124.8 339.4L133.0 340.0L141.2 341.3L149.4 343.0L157.6 344.9L165.8 346.5L174.0 347.8L182.2 348.5L190.4 348.4L198.6 347.4L206.8 345.5L215.0 342.7L223.2 339.2L231.4 335.2L239.6 330.9L247.8 326.6L256.0 322.5L264.2 319.0L272.4 316.2L280.6 314.3L288.8 313.5L297.0 313.9L305.2 315.3L313.4 317.7L321.6 321.0L329.8 324.8L338.0 329.0L346.2 333.3L354.4 337.5L362.6 341.3L370.8 344.5L379.0 347.0L387.2 348.9L395.4 350.0L403.6 350.7L411.8 351.1L420.0 352.0L420 352Z\" fill=\"#C2A6FF\"/><rect x=\"76\" y=\"352\" width=\"360\" height=\"56\" rx=\"14\" fill=\"#F2F2F0\"/></svg>",
  },
  {
    id: 'stamp-n-ship', name: 'Stamp\u2019n\u2019ship', status: 'live',  // live 5 Dec
    pitch: {
      en: "Envelopes printed with the buyer's address and the stamp you bought.",
      fr: "Vos enveloppes imprimées avec l'adresse de l'acheteur et le timbre acheté.",
      de: 'Bedruckt Umschläge mit der Käuferadresse und Ihrer gekauften Briefmarke.',
    },
    icon: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 512.0 512.0\"><defs><mask id=\"bcs-tools-sns-estds\" maskUnits=\"userSpaceOnUse\" x=\"0\" y=\"0\" width=\"512\" height=\"512\"><rect x=\"40\" y=\"186\" width=\"400\" height=\"296\" rx=\"26\" fill=\"#fff\"/><rect x=\"256\" y=\"8\" width=\"264\" height=\"264\" rx=\"10\" fill=\"#000\"/></mask><mask id=\"bcs-tools-sns-sstds\" maskUnits=\"userSpaceOnUse\" x=\"0\" y=\"0\" width=\"512\" height=\"512\"><rect x=\"284\" y=\"36\" width=\"208\" height=\"208\" rx=\"3\" fill=\"#fff\"/><circle cx=\"310.0\" cy=\"36.0\" r=\"16\" fill=\"#000\"/><circle cx=\"310.0\" cy=\"244.0\" r=\"16\" fill=\"#000\"/><circle cx=\"362.0\" cy=\"36.0\" r=\"16\" fill=\"#000\"/><circle cx=\"362.0\" cy=\"244.0\" r=\"16\" fill=\"#000\"/><circle cx=\"414.0\" cy=\"36.0\" r=\"16\" fill=\"#000\"/><circle cx=\"414.0\" cy=\"244.0\" r=\"16\" fill=\"#000\"/><circle cx=\"466.0\" cy=\"36.0\" r=\"16\" fill=\"#000\"/><circle cx=\"466.0\" cy=\"244.0\" r=\"16\" fill=\"#000\"/><circle cx=\"284.0\" cy=\"62.0\" r=\"16\" fill=\"#000\"/><circle cx=\"492.0\" cy=\"62.0\" r=\"16\" fill=\"#000\"/><circle cx=\"284.0\" cy=\"114.0\" r=\"16\" fill=\"#000\"/><circle cx=\"492.0\" cy=\"114.0\" r=\"16\" fill=\"#000\"/><circle cx=\"284.0\" cy=\"166.0\" r=\"16\" fill=\"#000\"/><circle cx=\"492.0\" cy=\"166.0\" r=\"16\" fill=\"#000\"/><circle cx=\"284.0\" cy=\"218.0\" r=\"16\" fill=\"#000\"/><circle cx=\"492.0\" cy=\"218.0\" r=\"16\" fill=\"#000\"/><rect x=\"284\" y=\"119.2\" width=\"208\" height=\"41.6\" fill=\"#000\"/></mask></defs><rect width=\"512\" height=\"512\" fill=\"#F2F2F0\" mask=\"url(#bcs-tools-sns-estds)\"/><rect width=\"512\" height=\"512\" fill=\"#4466FF\" mask=\"url(#bcs-tools-sns-sstds)\"/></svg>",
  },
  {
    id: 'cardscale', name: 'Cardscale', status: 'soon',
    pitch: {
      en: "Card art upscaled on your own computer, ready to print at 63 × 88 mm.",
      fr: "Illustrations de cartes agrandies sur votre ordinateur, prêtes à imprimer en 63 × 88 mm.",
      de: "Kartenbilder auf Ihrem eigenen Rechner hochskaliert, druckfertig in 63 × 88 mm.",
    },
    icon: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 512.0 512.0\"><g transform=\"translate(256 256) scale(1.0286) translate(-258.90 -256.00)\"><rect x=\"110.5\" y=\"110.5\" width=\"41.0\" height=\"41.0\" fill=\"#F2F2F0\"/><rect x=\"110.5\" y=\"160.5\" width=\"41.0\" height=\"41.0\" fill=\"#F2F2F0\"/><rect x=\"110.5\" y=\"210.5\" width=\"41.0\" height=\"41.0\" fill=\"#F2F2F0\"/><rect x=\"110.5\" y=\"260.5\" width=\"41.0\" height=\"41.0\" fill=\"#F2F2F0\"/><rect x=\"110.5\" y=\"310.5\" width=\"41.0\" height=\"41.0\" fill=\"#F2F2F0\"/><rect x=\"110.5\" y=\"360.5\" width=\"41.0\" height=\"41.0\" fill=\"#F2F2F0\"/><rect x=\"160.5\" y=\"60.5\" width=\"41.0\" height=\"41.0\" fill=\"#F2F2F0\"/><rect x=\"160.5\" y=\"110.5\" width=\"41.0\" height=\"41.0\" fill=\"#F2F2F0\"/><rect x=\"160.5\" y=\"160.5\" width=\"41.0\" height=\"41.0\" fill=\"#F2F2F0\"/><rect x=\"160.5\" y=\"210.5\" width=\"41.0\" height=\"41.0\" fill=\"#F2F2F0\"/><rect x=\"160.5\" y=\"260.5\" width=\"41.0\" height=\"41.0\" fill=\"#F2F2F0\"/><rect x=\"160.5\" y=\"310.5\" width=\"41.0\" height=\"41.0\" fill=\"#F2F2F0\"/><rect x=\"160.5\" y=\"360.5\" width=\"41.0\" height=\"41.0\" fill=\"#F2F2F0\"/><rect x=\"160.5\" y=\"410.5\" width=\"41.0\" height=\"41.0\" fill=\"#F2F2F0\"/><rect x=\"210.5\" y=\"60.5\" width=\"41.0\" height=\"41.0\" fill=\"#F2F2F0\"/><rect x=\"210.5\" y=\"110.5\" width=\"41.0\" height=\"41.0\" fill=\"#F2F2F0\"/><rect x=\"210.5\" y=\"160.5\" width=\"41.0\" height=\"41.0\" fill=\"#F2F2F0\"/><rect x=\"210.5\" y=\"210.5\" width=\"41.0\" height=\"41.0\" fill=\"#F2F2F0\"/><rect x=\"210.5\" y=\"260.5\" width=\"41.0\" height=\"41.0\" fill=\"#F2F2F0\"/><rect x=\"210.5\" y=\"310.5\" width=\"41.0\" height=\"41.0\" fill=\"#F2F2F0\"/><rect x=\"210.5\" y=\"360.5\" width=\"41.0\" height=\"41.0\" fill=\"#F2F2F0\"/><rect x=\"210.5\" y=\"410.5\" width=\"41.0\" height=\"41.0\" fill=\"#F2F2F0\"/><path d=\"M256.0 46H380.8A25.6 25.6 0 0 1 406.3 71.6V440.4A25.6 25.6 0 0 1 380.8 466H256.0Z\" fill=\"#FF6A2B\"/><rect x=\"255.0\" y=\"214.0\" width=\"152.3\" height=\"84.0\" fill=\"#0A0A0C\"/></g></svg>",
  },
  {
    id: 'caliprint', name: 'CaliPrint', status: 'soon',  // Owner's decision, 4 Dec (via HQ): on the hub and here as coming soon
    pitch: {  // EN: CaliPrint's own setupTitle (caliprint/src/i18n.js); FR/DE: Frontend's translation, checked by the copy editor (4 Dec)
      en: 'Line up both sides of your prints.',
      fr: 'Alignez le recto et le verso de vos impressions.',
      de: 'Richten Sie Vorder- und Rückseite Ihrer Drucke aufeinander aus.',
    },
    icon: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 512.0 512.0\"><g transform=\"translate(256 256) scale(0.8438) translate(-256.00 -256.00)\"><rect x=\"168\" y=\"64\" width=\"280\" height=\"280\" rx=\"40\" fill=\"#FF4F5E\"/><defs><mask id=\"bcs-tools-cp-fsd\" maskUnits=\"userSpaceOnUse\" x=\"0\" y=\"0\" width=\"512\" height=\"512\"><rect x=\"64\" y=\"168\" width=\"280\" height=\"280\" rx=\"40\" fill=\"#fff\"/><rect x=\"142\" y=\"38\" width=\"332\" height=\"332\" rx=\"66\" fill=\"none\" stroke=\"#000\" stroke-width=\"26\"/></mask></defs><rect width=\"512\" height=\"512\" fill=\"#F2F2F0\" mask=\"url(#bcs-tools-cp-fsd)\"/></g></svg>",
  },
  {
    id: 'e1-calibration', status: 'live',
    name: { en: 'E1 calibration sheets', fr: 'Feuilles de calibrage E1', de: 'E1-Kalibrierbögen' },
    pitch: {
      en: 'Camera calibration sheets for the eufyMake E1, ready to print.',
      fr: "Feuilles de calibrage caméra pour l'eufyMake E1, prêtes à imprimer.",
      de: 'Kamera-Kalibrierbögen für den eufyMake E1, druckfertig.',
    },
    icon: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 512.0 512.0\"><defs><mask id=\"bcs-tools-e1-e1eds\" maskUnits=\"userSpaceOnUse\" x=\"0\" y=\"0\" width=\"512\" height=\"512\"><rect x=\"104\" y=\"48\" width=\"304\" height=\"416\" rx=\"22\" fill=\"#fff\"/><rect x=\"148\" y=\"92\" width=\"152\" height=\"152\" rx=\"6\" fill=\"#000\"/></mask></defs><rect width=\"512\" height=\"512\" fill=\"#F2F2F0\" mask=\"url(#bcs-tools-e1-e1eds)\"/><path d=\"M170 222V114H278\" fill=\"none\" stroke=\"#3CCFB4\" stroke-width=\"24\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><rect x=\"148\" y=\"378\" width=\"216\" height=\"40\" rx=\"8\" fill=\"#3CCFB4\"/></svg>",
  },
];
