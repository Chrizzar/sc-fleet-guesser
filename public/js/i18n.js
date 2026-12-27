// i18n.js — EN (default) + DA. Ship names / manufacturer names / roles are never translated.
export const STRINGS = {
  en: {
    title: "Fleet Guesser",
    subtitle: "The Star Citizen ship guessing game — guess the ship in as few guesses as possible",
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
    closeLabel: "Close",
    statsButton: "Statistics",
    statsScores: "Scores",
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
    startGame: "Start Game",
    search: "Enter ship name...",
    back: "Back",
    guessPrompt: "Guess a ship",
    guessButton: "Guess",
    alreadyGuessed: "Already guessed!",
    notInPool: "Not in the current pool",
    guesses: "Guesses",
    pool: "Pool",
    solvedIn: (n) => `You solved this Fleet Guesser puzzle in ${n} guess${n === 1 ? "" : "es"}!`,
    searchShip: "Enter Ship Name...",
    searchVehicle: "Enter Ground Vehicle Name...",
    searchBoth: "Enter Ship or Ground Vehicle Name...",
    enterName: "Please enter a name first.",
    notExist: "This ship/vehicle does not exist.",
    hintsAllTitle: "Hints for this game",
    creditsRSI: "All Credits to Roberts Space Industries",
    helpTitle: "How to Play",
    helpIntro: "Guess the hidden Star Citizen ship or ground vehicle in as few guesses as possible.",
    helpCorrect: "Correct",
    helpClose: "Close",
    helpIncorrect: "Incorrect",
    helpB1: "Type a name (or part of it) and press Enter or Guess; autocomplete suggests matches.",
    helpB2: "Green = correct value. Orange = close and Red = Wrong with both ↑/↓ arrows showing whether the hidden value is higher or lower.",
    confettiReplay: "Confetti again",
    settingsTitle: "Game settings",
    settingsOn: "On",
    settingsOff: "Off",
    helpB3: "Every guess row shows the full stats: manufacturer, roles, length, value, cargo, crew and release year.",
    helpB4: "Click a ship's picture to open its page on starcitizen.tools.",
    helpB5: "The 💡 bulb gives optional hints. Before a game you can filter ships/vehicles, unreleased entries, special editions and manufacturer search.",
    helpB6: "Fewest guesses wins; your results are kept under Statistics.",
    helpNoAgain: "Don't show this again.",
    specialLabel: "Special editions (harder)",
    statsTitle: "Your statistics",
    statsColDate: "Date",
    statsColShip: "Ship",
    statsColGuesses: "Guesses",
    statsColHints: "Hints",
    statsSummary: (played, avg, best) => `${played} game${played === 1 ? "" : "s"} played · average ${avg} · best ${best}`,
    // Tiered easter-egg lines; thresholds are high on purpose (user feedback 2026-12-27)
    statsConfetti: (n) => {
      const base = `🎉 Confetti replayed ${n} time${n === 1 ? "" : "s"}`;
      if (n >= 250) return `${base} — legend of the fleet. CIG salutes you.`;
      if (n >= 100) return `${base} — the confetti itself fears you.`;
      if (n >= 50) return `${base} — certified celebration engineer!`;
      if (n >= 25) return `${base} — a party enthusiast, huh?`;
      if (n >= 10) return `${base} — warming up.`;
      return `${base}.`;
    },
    statsPlayed: "Total Games Played",
    statsAvg: "Average Score",
    statsGuesses: "Guesses",
    statsUnique: "Unique Guesses",
    shareHeadline: (name, n) => `I found the ${name} in ${n} attempt${n === 1 ? "" : "s"}!`,
    copy: "Copy",
    copied: "Copied!",
    post: "Post",
    playAgain: "Play Again",
    playAgainDesc: "Guess Star Citizen ships without limit.",
    changeSettings: "Change Settings",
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
    title: "Fleet Guesser",
    subtitle: "Star Citizens skibsgætte-spil — gæt skibet på så få gæt som muligt",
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
    hintDone: "Der er ikke flere hints.",
    closeLabel: "Luk",
    statsButton: "Statistik",
    statsScores: "Scores",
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
    startGame: "Start Spil",
    search: "Indtast skibsnavn...",
    back: "Tilbage",
    guessPrompt: "Gæt et skib",
    guessButton: "Gæt",
    alreadyGuessed: "Allerede gættet!",
    notInPool: "Ikke i den nuværende pulje",
    guesses: "Gæt",
    pool: "Pulje",
    solvedIn: (n) => `Du løste dette Fleet Guesser-puslespil på ${n} gæt!`,
    searchShip: "Indtast skibsnavn...",
    searchVehicle: "Indtast køretøjsnavn...",
    searchBoth: "Indtast skibs- eller køretøjsnavn...",
    enterName: "Indtast venligst et navn først.",
    notExist: "Dette skib/fartøj eksisterer ikke.",
    hintsAllTitle: "Hints til dette spil",
    creditsRSI: "Alle rettigheder tilhører Roberts Space Industries",
    helpTitle: "Sådan spilles der",
    helpIntro: "Gæt det skjulte Star Citizen-skib eller køretøj på så få gæt som muligt.",
    helpCorrect: "Korrekt",
    helpClose: "Tæt på",
    helpIncorrect: "Forkert",
    helpB1: "Skriv et navn (eller en del af det) og tryk Enter eller Gæt; autocomplete foreslår match.",
    helpB2: "Grøn = korrekt værdi. Orange = tæt på og Rød = forkert, med ↑/↓-pile der viser, om den skjulte værdi er højere eller lavere.",
    confettiReplay: "Konfetti igen",
    settingsTitle: "Spilindstillinger",
    settingsOn: "Til",
    settingsOff: "Fra",
    helpB3: "Hvert gæt viser alle stats: producent, roller, længde, værdi, last, besætning og udgivelsesår.",
    helpB4: "Klik på et skibs billede for at åbne dets side på starcitizen.tools.",
    helpB5: "💡-pæren giver valgfri hints. Før et spil kan du filtrere skibe/køretøjer, upublicerede, special-udgaver og producent-søgning.",
    helpB6: "Flest korrekt på færrest gæt vinder; dine resultater gemmes under Statistik.",
    helpNoAgain: "Vis ikke dette igen.",
    specialLabel: "Special-udgaver (sværere)",
    statsTitle: "Din statistik",
    statsColDate: "Dato",
    statsColShip: "Skib",
    statsColGuesses: "Gæt",
    statsColHints: "Hints",
    statsSummary: (played, avg, best) => `${played} spil · gennemsnit ${avg} · bedst ${best}`,
    statsConfetti: (n) => {
      const base = `🎉 Konfetti genvalgt ${n} gang${n === 1 ? "" : "e"}`;
      if (n >= 250) return `${base} — flåtens legende. CIG hilser dig.`;
      if (n >= 100) return `${base} — selve konfetten frygter dig.`;
      if (n >= 50) return `${base} — certificeret fest-ingeniør!`;
      if (n >= 25) return `${base} — festentusiast, ikke?`;
      if (n >= 10) return `${base} — varmer op.`;
      return `${base}.`;
    },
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
    changeSettings: "Ændre Indstillinger",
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