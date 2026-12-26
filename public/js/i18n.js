// i18n.js — EN (default) + DA. Ship names / manufacturer names / roles are never translated.
export const STRINGS = {
  en: {
    title: "Star Citizen Ship Guesser",
    subtitle: "Guess the ship in as few guesses as possible",
    modeSelect: "Choose game mode",
    singlePlayer: "Single-Player",
    singlePlayerDesc: "Play instantly — no room code needed",
    multiPlayer: "Multi-Player",
    multiPlayerDesc: "2–8 players join via room code",
    soon: "coming soon",
    contentFilter: "What should the game include?",
    ships: "Ships",
    groundVehicles: "Ground Vehicles",
    includeUnreleased: "Include Unreleased Ships & Ground Vehicles",
    mfrSearch: "Manufacturer search (easier)",
    hintsLabel: "Hints (easier)",
    hint: "Hint",
    hintDone: "No more hints.",
    hintType: (v) => (v === "vehicle" ? "It's a ground vehicle." : "It's a ship."),
    hintMfrFirst: (c) => `Manufacturer starts with "${c}".`,
    hintLength: (b) =>
      ({ short: "It's compact (under 30 m).", medium: "Medium-sized (30–80 m).", long: "It's a big one (over 80 m)." })[b] ?? "",
    hintRole: (c) =>
      ({
        combat: "Used for combat.",
        cargo: "Used for hauling or cargo.",
        industry: "Used for mining or salvage.",
        exploration: "Used for exploration or science.",
        racing: "Built for racing.",
        medical: "Used for medical work.",
      })[c] ?? "A specialist craft.",
    hintEra: (e) =>
      ({
        early: "Released before 2020.",
        recent: "Released 2020 or later.",
        future: "Released very recently.",
        unreleased: "Not released yet (unreleased).",
      })[e] ?? "",
    filterError: "Select at least Ships or Ground Vehicles.",
    startGame: "Start game",
    search: "Enter ship name...",
    back: "Back",
    guessPrompt: "Guess a ship",
    guessButton: "Guess",
    alreadyGuessed: "Already guessed!",
    notInPool: "Not in the current pool",
    guesses: "Guesses",
    pool: "Pool",
    solvedIn: (n) => `You solved this STARDLE in ${n} guess${n === 1 ? "" : "es"}!`,
    statsPlayed: "Total Played",
    statsAvg: "Average Score",
    statsGuesses: "Guesses",
    statsUnique: "Unique Guesses",
    shareHeadline: (name, n) => `I found the ${name} in ${n} attempt${n === 1 ? "" : "s"}!`,
    copy: "Copy",
    copied: "Copied!",
    post: "Post",
    playAgain: "Play Again",
    playAgainDesc: "Guess Star Citizen ships without limit.",
    changeSettings: "Change settings",
    columns: {
      ship: "Ship",
      manufacturer: "Manufacturer",
      roles: "Role(s)",
      length: "Length",
      cost: "Value",
      cargo: "Cargo",
      crew: "Crew",
      year: "Release year",
    },
    unreleased: "Unreleased",
    credit: "Data & images: api.star-citizen.wiki / starcitizen.tools — fan project, non-commercial.",
  },
  da: {
    title: "Star Citizen Skibsgætte-spil",
    subtitle: "Gæt skibet på så få gæt som muligt",
    modeSelect: "Vælg spillertilstand",
    singlePlayer: "Enspiller",
    singlePlayerDesc: "Spil med det samme — uden rumkode",
    multiPlayer: "Flerspiller",
    multiPlayerDesc: "2–8 spillere deltager med rumkode",
    soon: "kommer snart",
    contentFilter: "Hvad skal spillet indeholde?",
    ships: "Skibe",
    groundVehicles: "Køretøjer",
    includeUnreleased: "Inkluder upublicerede skibe og køretøjer",
    mfrSearch: "Producent-søgning (nemmere)",
    hintsLabel: "Hints (nemmere)",
    hint: "Hint",
    hintDone: "Flere hints ikke.",
    hintType: (v) => (v === "vehicle" ? "Det er et køretøj." : "Det er et skib."),
    hintMfrFirst: (c) => `Producenten starter med "${c}".`,
    hintLength: (b) =>
      ({ short: "Den er kompakt (under 30 m).", medium: "Mellemstor (30–80 m).", long: "Den er stor (over 80 m)." })[b] ?? "",
    hintRole: (c) =>
      ({
        combat: "Bruges til kamp.",
        cargo: "Bruges til fragter eller last.",
        industry: "Bruges til minedrift eller bjergning.",
        exploration: "Bruges til udforskning eller videnskab.",
        racing: "Bygget til racering.",
        medical: "Bruges til medicinsk arbejde.",
      })[c] ?? "Et specialfartøj.",
    hintEra: (e) =>
      ({
        early: "Udgivet før 2020.",
        recent: "Udgivet 2020 eller senere.",
        future: "Udgivet meget for nylig.",
        unreleased: "Endnu ikke udgivet (upubliceret).",
      })[e] ?? "",
    filterError: "Vælg mindst Skibe eller Køretøjer.",
    startGame: "Start spil",
    search: "Indtast skibsnavn...",
    back: "Tilbage",
    guessPrompt: "Gæt et skib",
    guessButton: "Gæt",
    alreadyGuessed: "Allerede gættet!",
    notInPool: "Ikke i den nuværende pulje",
    guesses: "Gæt",
    pool: "Pulje",
    solvedIn: (n) => `Du løste denne STARDLE på ${n} gæt!`,
    statsPlayed: "Antal spil",
    statsAvg: "Gennemsnit",
    statsGuesses: "Gæt",
    statsUnique: "Unikke gæt",
    shareHeadline: (name, n) => `Jeg fandt ${name} på ${n} forsøg!`,
    copy: "Kopiér",
    copied: "Kopieret!",
    post: "Del",
    playAgain: "Spil igen",
    playAgainDesc: "Gæt Star Citizen-skibe uden grænser.",
    changeSettings: "Ændre indstillinger",
    columns: {
      ship: "Skib",
      manufacturer: "Producent",
      roles: "Rolle(r)",
      length: "Længde",
      cost: "Værdi",
      cargo: "Last",
      crew: "Besætning",
      year: "Udgivelsesår",
    },
    unreleased: "Upubliceret",
    credit: "Data & billeder: api.star-citizen.wiki / starcitizen.tools — fan-projekt, ikke-kommercielt.",
  },
};

let current = "en";

export function setLang(lang) {
  current = STRINGS[lang] ? lang : "en";
}

export function getLang() {
  return current;
}

export function t(key) {
  const lookup = (obj, k) => k.split(".").reduce((o, p) => (o ? o[p] : undefined), obj);
  return lookup(STRINGS[current], key) ?? lookup(STRINGS.en, key) ?? key;
}