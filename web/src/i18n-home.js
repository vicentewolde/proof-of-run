// Spanish for the home (profile, activities, coach calendar, contacts), the create form's dates, custom distance and
// stake, the server-restart banner and the wallet switch. i18n.js looks keys up here after its own tables.
// Keys starting with "@" are attributes (placeholder, aria-label, title) of the static page.
export const HOME = {
  // server restarting (main.js boot)
  "The Run or Pay server is restarting or unreachable. Retrying in {s} s…": "El servidor de Run or Pay se está reiniciando o no responde. Reintentando en {s} s…",
  "Retry now": "Reintentar ahora",
  "Connecting…": "Conectando…",
  "The server is not answering yet, so this button cannot work right now. It retries by itself: try again in a few seconds.":
    "El servidor todavía no responde, así que este botón no puede funcionar ahora. Se reintenta solo: prueba de nuevo en unos segundos.",
  // switch wallet / sign out
  "Switch wallet / Sign out": "Cambiar de wallet / Salir",
  "Varial is disconnected in this browser. Connect it again any time, or try the passkey wallet as someone without a wallet.":
    "Varial quedó desconectada en este navegador. Conéctala de nuevo cuando quieras, o prueba la wallet con passkey como alguien sin wallet.",

  // app nav
  "@Sections": "Secciones",
  "Profile": "Perfil",
  "Activities": "Actividades",
  "✦ Coach": "✦ Coach",
  "Contacts": "Contactos",

  // create form: goal types in plain words
  "Early morning": "Madrugada",
  "Add up the km in as many runs as you like between two dates.": "Suma los km en todas las salidas que quieras entre dos fechas.",
  "One effort: the distance within a target time. The clock starts when you sign.": "Un solo esfuerzo: la distancia dentro de un tiempo objetivo. El reloj parte cuando firmas.",
  "The distance run between 05:00 and 07:30 on a day you pick.": "La distancia corrida entre las 05:00 y las 07:30 del día que elijas.",
  // custom distance
  "Other distance": "Otra distancia",
  "@Other distance in km": "Otra distancia en km",
  "Type a distance between 1 and 1000 km.": "Escribe una distancia entre 1 y 1000 km.",
  // the window with dates
  "When": "Cuándo",
  "This week (Mon–Sun)": "Esta semana (lun–dom)",
  "Next week (Mon–Sun)": "Próxima semana (lun–dom)",
  "From": "Desde",
  "To (inclusive)": "Hasta (inclusive)",
  "@Start date": "Fecha de inicio",
  "Pick an end date on or after the start date, in the future.": "Elige una fecha de término igual o posterior al inicio, en el futuro.",
  "You stake <b>{amount} USDC</b> to run <b>{km} km</b> between <b>{from}</b> and <b>{to}</b> ({n} days). Runs before {from} do not count. Miss it and it goes to <b>{dest}</b>.":
    "Apuestas <b>{amount} USDC</b> a correr <b>{km} km</b> entre el <b>{from}</b> y el <b>{to}</b> ({n} días). Lo que corras antes del {from} no cuenta. Si no cumples, se va a <b>{dest}</b>.",
  "Runs between {from} and {to} count ({n} days).": "Cuentan las salidas entre {from} y {to} ({n} días).",
  "Starts {when}. Only runs from then until {end} count; come back then to prove them.":
    "Empieza el {when}. Solo cuentan las salidas desde entonces hasta {end}; vuelve en esas fechas para probarlas.",
  // custom stake
  "Other amount": "Otro monto",
  "@Stake in USDC": "Apuesta en USDC",
  "Any amount from 1 up to {max} USDC (test money).": "Cualquier monto desde 1 hasta {max} USDC (plata de prueba).",
  "The stake can be up to {max} USDC.": "La apuesta puede ser de hasta {max} USDC.",
  // witness and club pool by name
  "@Club pool: a contact, name*domain or G address": "Pozo del club: un contacto, nombre*dominio o dirección G",
  "Pick a witness from your contacts, or type a name, a name*domain (Stellar federation) or a G address.":
    "Elige un testigo de tus contactos, o escribe un nombre, un nombre*dominio (federación de Stellar) o una dirección G.",
  "Empty: {addr} (Run or Pay test witness)": "Vacío: {addr} (testigo de prueba de Run or Pay)",
  "Witness: ": "Testigo: ",
  "Pick the club pool from your contacts, or paste its Stellar address (starts with G).": "Elige el pozo del club en tus contactos, o pega su dirección Stellar (empieza con G).",
  "Not sure how far or how much?": "¿No sabes cuánto correr o apostar?",
  "✦ Ask the coach": "✦ Pregúntale al coach",
  "Goal set in the form: {km} km in {d} days. Check it and stake.": "Meta puesta en el formulario: {km} km en {d} días. Revísala y apuesta.",

  // challenge card: the public page
  "Public page": "Página pública",
  "Friends can follow, sponsor or bet on it there.": "Ahí tus amigos pueden seguirlo, patrocinarlo o apostar.",

  // contacts (contacts.js)
  "My contacts": "Mis contactos",
  "Name, name*domain or G address": "Nombre, nombre*dominio o dirección G",
  "Club": "Club",
  "Friend": "Amigo",
  "No contact matches.": "Ningún contacto coincide.",
  "No contacts yet. Add friends and clubs once, then pick them by name.": "Aún no tienes contactos. Agrega amigos y clubes una vez y después elígelos por nombre.",
  "Manage my contacts…": "Gestionar mis contactos…",
  "Looking up {name}…": "Buscando {name}…",
  "Friends and clubs, by name. Kept only in this browser. Pick them as witness or club pool, and see them by name across the app.":
    "Amigos y clubes, por nombre. Se guardan solo en este navegador. Elígelos como testigo o pozo del club, y míralos por su nombre en toda la app.",
  "Add a contact": "Agregar contacto",
  "Edit contact": "Editar contacto",
  "e.g. Coach Ana, Running club": "ej. Coach Ana, Club de running",
  "Stellar address": "Dirección Stellar",
  "G… or name*domain.com": "G… o nombre*dominio.com",
  "Save contact": "Guardar contacto",
  "Delete {name} from your contacts?": "¿Borrar a {name} de tus contactos?",
  "Give the contact a name (2 characters or more).": "Ponle un nombre al contacto (2 caracteres o más).",
  "You already have a contact called {name}.": "Ya tienes un contacto llamado {name}.",
  "Paste a G address or a name*domain address.": "Pega una dirección G o una dirección nombre*dominio.",
  "Saved: {name}.": "Guardado: {name}.",
  "Edit": "Editar",
  "Delete": "Borrar",
  "No contacts yet.": "Aún no tienes contactos.",
  "That is not a valid name*domain address.": "Esa no es una dirección nombre*dominio válida.",
  "Could not read {domain}'s stellar.toml.": "No se pudo leer el stellar.toml de {domain}.",
  "{domain} has no federation server.": "{domain} no tiene servidor de federación.",
  "{name} was not found.": "No se encontró {name}.",
  "That G address is not valid: check it is complete (56 characters).": "Esa dirección G no es válida: revisa que esté completa (56 caracteres).",
  "No contact, name or address \"{name}\". Paste a G address, a name*domain or add the person to your contacts.":
    "No hay contacto, nombre ni dirección \"{name}\". Pega una dirección G, un nombre*dominio o agrega a la persona a tus contactos.",

  // runner profile (profile.js)
  "Runner": "Corredor",
  "Medals and stamps": "Medallas y sellos",
  "Best times": "Mejores tiempos",
  "Goals met": "Metas cumplidas",
  "Streak": "Racha",
  "Could not load your totals right now.": "No se pudieron cargar tus totales ahora.",
  "On-chain stamp": "Sello en la cadena",
  "Verified, stamp pending": "Verificado, sello pendiente",
  "Meet a goal to earn your first stamp.": "Cumple una meta para ganar tu primer sello.",
  "Finisher": "Finisher",
  "Bounty": "Recompensa",
  "Stamp": "Sello",
  "Half": "Media",
  "Marathon": "Maratón",
  "proven time trial #{id}": "contrarreloj probada #{id}",
  "From the details of your last {n} runs on Strava (fetched a few per visit, kept in this browser).":
    "Del detalle de tus últimas {n} carreras en Strava (se leen unas pocas por visita y quedan en este navegador).",
  "Connect Strava to see your best 5k, 10k, half and marathon times. Without it, only proven time trials show here.":
    "Conecta Strava para ver tus mejores tiempos en 5k, 10k, media y maratón. Sin Strava, aquí solo aparecen las contrarrelojes probadas.",

  // recent activities (profile.js)
  "Recent activities": "Actividades recientes",
  "Strava": "Strava",
  "On Garmin? Garmin has no public API we can use, so link Garmin Connect to Strava (Garmin Connect app → Settings → Connected apps → Strava) and your runs show up here. Coros, Polar and Apple Watch sync to Strava too.":
    "¿Usas Garmin? Garmin no tiene una API pública que podamos usar, así que conecta Garmin Connect con Strava (app Garmin Connect → Configuración → Aplicaciones conectadas → Strava) y tus carreras aparecerán aquí. Coros, Polar y Apple Watch también sincronizan con Strava.",
  "Connect Strava and your last activities show up here: pace, heart rate, elevation, a sketch of the route, and which challenge each one counted for.":
    "Conecta Strava y aquí verás tus últimas actividades: ritmo, pulso, desnivel, un dibujo de la ruta y para qué desafío contó cada una.",
  "Nothing on Strava yet. Go run, let your watch sync, then come back.": "Todavía no hay nada en Strava. Sal a correr, deja que tu reloj sincronice y vuelve.",
  "Route sketch": "Dibujo de la ruta",
  "Moving time": "Tiempo en movimiento",
  "Speed": "Velocidad",
  "Elevation": "Desnivel",
  "Heart rate": "Pulso",
  "bpm": "ppm",
  "Cadence": "Cadencia",
  "Calories": "Calorías",
  "counted for #{id} ({km} km goal)": "contó para el #{id} (meta de {km} km)",
  "Fits challenge #{id}, not proven yet": "Sirve para el desafío #{id}, aún sin probar",
  "Not part of a challenge": "No es parte de un desafío",
  "no GPS": "sin GPS",
  "View on Strava": "Ver en Strava",

  // coach (coach-ui.js)
  "Three goals for you. Tap one to use it in a new challenge.": "Tres metas para ti. Toca una para usarla en un desafío nuevo.",
  "Training plan": "Plan de entrenamiento",
  "Starts": "Empieza",
  "Plan length": "Duración del plan",
  "{n} weeks": "{n} semanas",
  "Plan for the challenge in the form: <b>{km} km</b>, {from} to {to}.": "Plan para el desafío del formulario: <b>{km} km</b>, del {from} al {to}.",
  "Week {n}": "Semana {n}",
  "Week": "Semana",
  "1 session": "1 sesión",
  "{n} sessions": "{n} sesiones",
  "Training plan, week by week": "Plan de entrenamiento, semana a semana",
  "Tempo": "Tempo",
  "Intervals": "Series",
};
