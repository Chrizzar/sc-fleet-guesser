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
    pickYourShip: "Pick your ship",
    pickYourShipHint: "Choose the ship you will hide from the guesser (you guessed it — the game assigns you a different ship to guess).",
    search: "Enter ship name...",
    yourPick: "Your pick",
    begin: "Begin guessing",
    back: "Back",
    guessPrompt: "Guess a ship",
    guessButton: "Guess",
    alreadyGuessed: "Already guessed!",
    notInPool: "Not in the current pool",
    guesses: "Guesses",
    won: "You got it!",
    wonIn: (n) => `Solved in ${n} guess${n === 1 ? "" : "es"}!`,
    playAgain: "Play again",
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
    multiPlayerDesc: "2–8 spillere joining med rumkode",
    soon: "kommer snart",
    contentFilter: "Hvad skal spillet indeholde?",
    ships: "Skibe",
    groundVehicles: "Kjøretøjer",
    includeUnreleased: "Inkluder upublicerede skibe og kjøretøjer",
    filterError: "Vælg mindst Skibe eller Ground Vehicles.",
    startGame: "Start spil",
    pickYourShip: "Vælg dit skib",
    pickYourShipHint: "Vælg skibet du gemmer fra gæteren (spillet tildeler dig et andet skib at gætte).",
    search: "Indtast skibsnavn...",
    yourPick: "Dit valg",
    begin: "Begynd at gætte",
    back: "Tilbage",
    guessPrompt: "Gæt et skib",
    guessButton: "Gæt",
    alreadyGuessed: "Allerede gættet!",
    notInPool: "Ikke i den nuværende pulje",
    guesses: "Gæt",
    won: "Du klarede det!",
    wonIn: (n) => `Løst på ${n} gæt!`,
    playAgain: "Spil igen",
    changeSettings: "Ændre indstillinger",
    columns: {
      ship: "Skib",
      manufacturer: "Producent",
      roles: "Rolle(r)",
      length: "Længde",
      cost: "Værdi",
      cargo: "Frugt",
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