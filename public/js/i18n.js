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
      cargo: "Frakt",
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