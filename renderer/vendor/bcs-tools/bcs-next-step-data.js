// The "next step" hints the owner picked on 5 Dec 2026 (copy/tool-funnel-plan-2026-12-05.md, "the owner's picks").
// target: { tool } links to that tool on the downloads page, shown only once it's live.
// target: { papers } names papers in order of preference: the first one you can buy is used, and the hint
// stays hidden while none can be. {paper} in the text becomes that paper's site name.
// in: the tools that show it. EN/FR/DE checked by the copy editor (5 Dec); Legal's YES still needed before they ship.
// Shared source: software/shared/bcs-tools/. Copies in each tool are refreshed by sync.js.

export const BCS_NEXT_STEP_LABELS = {
  close: { en: 'Close', fr: 'Fermer', de: 'Schließen' },
  region: { en: 'Next step', fr: 'Étape suivante', de: 'Nächster Schritt' },
};

const BCS_NEXT_STEP_GET_PAPER = { en: 'Get this paper', fr: 'Voir ce papier', de: 'Dieses Papier ansehen' };

export const BCS_NEXT_STEPS = {
  // 2. Before export and print in the Studio
  'uvs-calibrate-first': {
    in: ['uv-texture-studio'],
    target: { tool: 'e1-calibration' },
    text: {
      en: 'Before you print, calibrate the E1 camera so the layers land on the card.',
      fr: "Avant d'imprimer, calibrez la caméra de l'E1 pour que les calques se posent bien sur la carte.",
      de: 'Kalibrieren Sie vor dem Druck die Kamera des E1, damit die Ebenen auf der Karte sitzen.',
    },
    cta: { en: 'Get the calibration sheets', fr: 'Obtenir les feuilles de calibrage', de: 'Kalibrierbögen holen' },
  },
  // 3. Studio files done
  'uvs-files-paper': {
    in: ['uv-texture-studio'],
    target: { papers: ['SRG', 'TWL', 'FOIL'] },
    text: {
      en: 'Your files are ready. Print them on {paper}.',
      fr: 'Vos fichiers sont prêts. Imprimez-les sur {paper}.',
      de: 'Ihre Dateien sind fertig. Drucken Sie sie auf {paper}.',
    },
    cta: BCS_NEXT_STEP_GET_PAPER,
  },
  // 4. CaliPrint, both sides line up
  'caliprint-aligned-paper': {
    in: ['caliprint'],
    target: { papers: ['BLK'] },
    text: {
      en: 'Both sides line up. On Black Core cardstock, the core stops the back showing through.',
      fr: "Recto et verso sont alignés. Sur le Black Core, l'âme du papier empêche le verso de transparaître.",
      de: 'Vorder- und Rückseite passen. Bei Black Core verhindert der Kern, dass die Rückseite durchscheint.',
    },
    cta: BCS_NEXT_STEP_GET_PAPER,
  },
  // 5. Inkdial result
  'inkdial-result-paper': {
    in: ['inkdial'],
    target: { papers: ['BLK', 'SRG', 'TWL'] },
    text: {
      en: 'Your colours are set for this printer and paper. Print the deck on {paper}.',
      fr: 'Vos couleurs sont réglées pour cette imprimante et ce papier. Imprimez le deck sur {paper}.',
      de: 'Ihre Farben sind auf diesen Drucker und dieses Papier abgestimmt. Drucken Sie das Deck auf {paper}.',
    },
    cta: BCS_NEXT_STEP_GET_PAPER,
  },
  // 6. Cardscale export done
  'cardscale-export-paper': {
    in: ['cardscale'],
    target: { papers: ['BLK', 'SRG', 'TWL'] },
    text: {
      en: 'Your cards are ready at 63 × 88 mm. Print them on {paper}.',
      fr: 'Vos cartes sont prêtes en 63 × 88 mm. Imprimez-les sur {paper}.',
      de: 'Ihre Karten sind fertig, in 63 × 88 mm. Drucken Sie sie auf {paper}.',
    },
    cta: BCS_NEXT_STEP_GET_PAPER,
  },
  // 7. Soft art
  'soft-art-cardscale': {
    in: ['uv-texture-studio', 'inkdial'],
    target: { tool: 'cardscale' },
    text: {
      en: 'Card art looking soft? Cardscale upscales it on your computer.',
      fr: "Illustration un peu floue ? Cardscale l'agrandit sur votre ordinateur.",
      de: 'Kartenbild unscharf? Cardscale skaliert es auf Ihrem Rechner hoch.',
    },
    cta: { en: 'Get Cardscale', fr: 'Obtenir Cardscale', de: 'Cardscale holen' },
  },
  // 8. Colours off
  'colours-inkdial': {
    in: ['cardscale', 'uv-texture-studio', 'caliprint'],
    target: { tool: 'inkdial' },
    text: {
      en: 'Prints not matching the card you designed? Inkdial dials in the colours with an A4 test sheet.',
      fr: "Impressions différentes de votre carte ? Inkdial ajuste les couleurs avec une feuille de test A4.",
      de: 'Ausdrucke weichen von Ihrer gestalteten Karte ab? Inkdial stimmt die Farben mit einem A4-Testblatt ab.',
    },
    cta: { en: 'Open Inkdial', fr: 'Ouvrir Inkdial', de: 'Inkdial öffnen' },
  },
  // 9. Backs too
  'backs-caliprint': {
    in: ['cardscale'],
    target: { tool: 'caliprint' },
    text: {
      en: 'Printing fronts and backs? CaliPrint lines both sides up.',
      fr: 'Vous imprimez recto et verso ? CaliPrint aligne les deux faces.',
      de: 'Sie drucken Vorder- und Rückseiten? CaliPrint richtet beide Seiten aufeinander aus.',
    },
    cta: { en: 'Get CaliPrint', fr: 'Obtenir CaliPrint', de: 'CaliPrint holen' },
  },
  // 13. Stamp'n'ship (Owner: the Cardscale line only, no paper)
  'sns-scans-cardscale': {
    in: ['stamp-n-ship'],
    target: { tool: 'cardscale' },
    text: {
      en: 'Scans too small for your listings? Cardscale upscales them on your computer.',
      fr: 'Scans trop petits pour vos annonces ? Cardscale les agrandit sur votre ordinateur.',
      de: 'Scans zu klein für Ihre Angebote? Cardscale skaliert sie auf Ihrem Rechner hoch.',
    },
    cta: { en: 'Get Cardscale', fr: 'Obtenir Cardscale', de: 'Cardscale holen' },
  },
};
