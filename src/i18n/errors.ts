/**
 * Backend (Rust) error messages are English; this translates them for the Romanian UI.
 * Exact messages map 1:1; messages with variable parts use patterns.
 * New Rust messages fall back to English until added here.
 */
import i18n from "i18next";

const RO_EXACT: Record<string, string> = {
  "Amount must be greater than 0": "Suma trebuie să fie mai mare decât 0",
  "An account with transactions can't change currency": "Un cont cu tranzacții nu își poate schimba moneda",
  "A relapse can't be in the future": "O recădere nu poate fi în viitor",
  "A section can't be moved inside itself": "O secțiune nu poate fi mutată în ea însăși",
  "A task's kind can't be changed": "Tipul unei sarcini nu poate fi schimbat",
  "Budget can't be negative": "Bugetul nu poate fi negativ",
  "Calorie goal must be between 800 and 10 000": "Obiectivul de calorii trebuie să fie între 800 și 10 000",
  "Calories burned must be between 0 and 10 000": "Caloriile arse trebuie să fie între 0 și 10 000",
  "Category doesn't match the transaction type": "Categoria nu se potrivește cu tipul tranzacției",
  "Category must be income or expense": "Categoria trebuie să fie de venituri sau de cheltuieli",
  "Choose a category (or destination account for transfers)": "Alege o categorie (sau contul destinație pentru transferuri)",
  "Choose a category": "Alege o categorie",
  "Choose the destination account": "Alege contul destinație",
  "Choose two different accounts": "Alege două conturi diferite",
  "Currency must be a 3-letter code": "Moneda trebuie să fie un cod din 3 litere",
  "Duration must be between 1 and 1440 minutes": "Durata trebuie să fie între 1 și 1440 de minute",
  "Each item needs a name, an amount above 0 and a price": "Fiecare produs are nevoie de nume, o cantitate peste 0 și un preț",
  "Each portion needs a name and an amount above 0": "Fiecare porție are nevoie de nume și o cantitate peste 0",
  "Empty the section before changing its type": "Golește secțiunea înainte de a-i schimba tipul",
  "Empty response": "Răspuns gol",
  "Enter a feed address, e.g. https://example.com/rss": "Introdu adresa fluxului, ex. https://example.com/rss",
  "Exchange rate must be greater than 0": "Cursul trebuie să fie mai mare decât 0",
  "Food and general items can't be mixed": "Alimentele și articolele generale nu pot fi amestecate",
  "Food and general sections can't be mixed": "Secțiunile de alimente și cele generale nu pot fi amestecate",
  "Height must be between 50 and 272 cm": "Înălțimea trebuie să fie între 50 și 272 cm",
  "Invalid account type": "Tip de cont invalid",
  "Invalid amount": "Cantitate invalidă",
  "Invalid card key": "Card invalid",
  "Invalid reason": "Motiv invalid",
  "Invalid transaction type": "Tip de tranzacție invalid",
  "Invalid type": "Tip invalid",
  "Kind must be food or general": "Tipul trebuie să fie alimente sau general",
  "Language must be English or Romanian": "Limba trebuie să fie engleza sau româna",
  "Low-stock level can't be negative": "Nivelul minim nu poate fi negativ",
  "Meal must be breakfast, lunch, dinner or snack": "Masa trebuie să fie mic dejun, prânz, cină sau gustare",
  "Name is required": "Numele este obligatoriu",
  "Nutrition values can't be negative": "Valorile nutriționale nu pot fi negative",
  "Only expenses can be itemised": "Doar cheltuielile pot avea produse",
  "Package size must be greater than 0": "Mărimea pachetului trebuie să fie mai mare decât 0",
  "Photo must be a JPEG": "Fotografia trebuie să fie JPEG",
  "Photo must be under 10 MB": "Fotografia trebuie să aibă sub 10 MB",
  "Priority must be 0–3": "Prioritatea trebuie să fie între 0 și 3",
  "Purchases can only go into a food section": "Cumpărăturile pot merge doar într-o secțiune de alimente",
  "Quantity can't be negative": "Cantitatea nu poate fi negativă",
  "Received amount must be greater than 0": "Suma primită trebuie să fie mai mare decât 0",
  "Reminders can be at most 7 days before": "Mementourile pot fi cel mult cu 7 zile înainte",
  "Repeat rule is required": "Regula de repetare este obligatorie",
  "Set a time to use reminders": "Setează o oră pentru mementouri",
  "Status must be pending, done or skipped": "Starea trebuie să fie în așteptare, făcută sau sărită",
  "Tag name is required": "Numele etichetei este obligatoriu",
  "That's before you started tracking this habit": "E înainte de a începe urmărirea acestui obicei",
  "The start can't be in the future": "Începutul nu poate fi în viitor",
  "Time must be HH:MM": "Ora trebuie să fie HH:MM",
  "Title is required": "Titlul este obligatoriu",
  "Unit must be g, ml or pcs": "Unitatea trebuie să fie g, ml sau buc",
  "Unknown account": "Cont necunoscut",
  "Unknown food": "Aliment necunoscut",
  "Unknown portion": "Porție necunoscută",
  "Unknown tag": "Etichetă necunoscută",
  "Use move to change a section's parent": "Folosește mutarea pentru a schimba părintele secțiunii",
  "Weekly change must be between 0 and 1.5 kg": "Schimbarea săptămânală trebuie să fie între 0 și 1,5 kg",
  "Weight must be between 20 and 500 kg": "Greutatea trebuie să fie între 20 și 500 kg",
  "Write your reason": "Scrie motivul",
  "You already follow this feed": "Urmărești deja acest flux",
  "not found": "nu a fost găsit",
  "Invalid app": "Aplicație invalidă",
  "Set a start time for the time range": "Setează ora de început a intervalului",
  "The end time must be after the start time": "Ora de final trebuie să fie după cea de început",
  "Invalid date range": "Interval de date invalid",
  "Pause must be between 3 and 300 seconds": "Pauza trebuie să fie între 3 și 300 de secunde",
  "Usage access is not granted": "Accesul la utilizare nu este permis",
};

const RO_PATTERNS: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/^Tag "(.+)" already exists$/, (m) => `Eticheta „${m[1]}” există deja`],
  [/^Invalid (sex|activity level|goal)$/, () => "Valoare invalidă"],
  [/^Invalid date: (.+)$/, (m) => `Dată invalidă: ${m[1]}`],
  [/^Invalid month: (.+)$/, (m) => `Lună invalidă: ${m[1]}`],
  [/^Invalid repeat rule: (.+)$/, (m) => `Regulă de repetare invalidă: ${m[1]}`],
  [/^No exchange rate for (\w+) yet — connect to the internet or enter the rate$/, (m) => `Încă nu există curs pentru ${m[1]} — conectează-te la internet sau introdu cursul`],
  [/^That doesn't look like an RSS\/Atom feed \((.+)\)$/, (m) => `Nu pare a fi un flux RSS/Atom (${m[1]})`],
  [/^network error: (.+)$/, (m) => `Eroare de rețea: ${m[1]}`],
  [/^Bad BNR response: (.+)$/, (m) => `Răspuns BNR invalid: ${m[1]}`],
];

/** Human-readable, translated text for an error thrown by a Tauri command (or anything else). */
export function errorText(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (i18n.language !== "ro") return msg;
  const exact = RO_EXACT[msg];
  if (exact) return exact;
  for (const [re, fmt] of RO_PATTERNS) {
    const m = msg.match(re);
    if (m) return fmt(m);
  }
  return msg;
}
