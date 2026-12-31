// Training lab (#coach-v1): the owner's marathon coach inside the Coach section. Three guided steps:
// 1 · Garmin (his own data through the official Garmin Personal API, synced on the server),
// 2 · race and goal (his race, PRs, heart rate),
// 3 · the dashboard: weeks to go, readiness, fitness/fatigue/form, Daniels paces, the marathon prediction range vs the goal.
// Every number comes from server/coach-lab.mjs (deterministic models); nothing from Strava is used here.
import "./lab.css";
import { lang, locale } from "./i18n.js";

const ES = {
  "Training lab": "Laboratorio de entrenamiento",
  "Your marathon coach on your own Garmin data. Only you see it.": "Tu coach de maratón con tus propios datos de Garmin. Solo tú lo ves.",
  "Open my lab": "Abrir mi laboratorio",
  "One signature proves it is you (nothing is sent to the network).": "Una firma prueba que eres tú (no se envía nada a la red).",
  "1 · Garmin": "1 · Garmin", "2 · Race and goal": "2 · Carrera y meta", "3 · Today": "3 · Hoy",
  "Garmin is not connected yet.": "Garmin todavía no está conectado.",
  "In Garmin Connect (web), open Settings → Personal API, choose “Create key”, accept the terms and pick one year.": "En Garmin Connect (web), abre Configuración → Personal API, elige «Create key», acepta los términos y elige un año.",
  "Save the key on the server as GARMIN_PERSONAL_API_KEY (never paste it in a chat). Then press Sync.": "Guarda la clave en el servidor como GARMIN_PERSONAL_API_KEY (nunca la pegues en un chat). Después aprieta Sincronizar.",
  "Open Garmin Connect ↗": "Abrir Garmin Connect ↗",
  "Connect your Garmin: your own key, only for your data.": "Conecta tu Garmin: tu propia clave, solo para tus datos.",
  "Open Garmin Connect on the web (link below) and sign in.": "Abre Garmin Connect en la web (enlace de abajo) e inicia sesión.",
  "Choose “Create key”, accept Garmin's terms and pick one year.": "Elige «Create key», acepta los términos de Garmin y elige un año.",
  "Copy the key (Garmin shows it only once) and paste it here.": "Copia la clave (Garmin la muestra una sola vez) y pégala aquí.",
  "Your Garmin key": "Tu clave de Garmin", "Connect Garmin": "Conectar Garmin", "Checking with Garmin…": "Verificando con Garmin…",
  "Garmin accepted your key. Your history is coming in: it can take a few minutes.": "Garmin aceptó tu clave. Estamos trayendo tu historial: puede tardar unos minutos.",
  "It is kept encrypted on the server and only used to read your own runs, sleep and HRV. You can disconnect it here or delete it in Garmin Connect at any time.": "Se guarda cifrada en el servidor y solo se usa para leer tus corridas, sueño y VFC. Puedes desconectarla aquí o borrarla en Garmin Connect cuando quieras.",
  "Disconnect Garmin": "Desconectar Garmin", "Your Garmin key is connected.": "Tu clave de Garmin está conectada.",
  "The key expires on the date you chose in Garmin: create a new one then and paste it here.": "La clave vence en la fecha que elegiste en Garmin: entonces crea una nueva y pégala aquí.",
  "Disconnect? Your runs stay; the lab stops syncing.": "¿Desconectar? Tus corridas quedan; el laboratorio deja de sincronizar.",
  "Yes, disconnect": "Sí, desconectar", "Cancel": "Cancelar",
  "e.g. Santiago Marathon": "ej. Maratón de Santiago",
  "that does not look like a Garmin Personal API key: copy it again from Garmin Connect": "eso no parece una clave de la API personal de Garmin: cópiala de nuevo desde Garmin Connect",
  "Garmin did not accept that key: create a new one in Garmin Connect": "Garmin no aceptó esa clave: crea una nueva en Garmin Connect",
  "the training lab is full on this server for now": "el laboratorio está lleno en este servidor por ahora",
  "You used all of today's coach messages. Back tomorrow!": "Usaste todos los mensajes al coach de hoy. ¡Vuelve mañana!",
  "The AI coach reached this month's limit. It is back on the 1st; the plan, the scores and Telegram keep working.": "El coach con IA llegó al límite de este mes. Vuelve el día 1; el plan, los puntajes y Telegram siguen funcionando.",
  "You used this month's AI coach allowance. It is back on the 1st; the plan, the scores and Telegram keep working.": "Usaste tu cupo de coach con IA de este mes. Vuelve el día 1; el plan, los puntajes y Telegram siguen funcionando.",
  "Sync Garmin": "Sincronizar Garmin", "Syncing…": "Sincronizando…",
  "Never synced": "Nunca sincronizado", "Last sync": "Última sincronización",
  "{r} runs · {d} days of sleep and HRV": "{r} carreras · {d} días de sueño y VFC",
  "Race": "Carrera", "Date": "Fecha", "Goal time": "Tiempo meta", "Best recent times": "Mejores tiempos recientes",
  "Max HR": "FC máx.", "Resting HR": "FC en reposo", "Days per week": "Días por semana", "Notes for the coach": "Notas para el coach",
  "injuries, schedule, terrain…": "lesiones, horarios, terreno…",
  "Save": "Guardar", "Saved.": "Guardado.",
  "weeks to go": "semanas", "to": "para",
  "Readiness": "Disposición", "Fitness": "Forma física", "Fatigue": "Fatiga", "Form": "Frescura",
  "HRV": "VFC", "resting HR": "FC reposo", "above your usual": "sobre lo habitual",
  "green": "verde", "amber": "ámbar", "red": "rojo", "unknown": "sin datos",
  "Train as planned.": "Entrena según el plan.", "Keep it easy today.": "Hoy suave.", "Rest or very easy.": "Descanso o muy suave.",
  "Needs 14 days of HRV from the watch.": "Necesita 14 días de VFC del reloj.",
  "Paces (Daniels)": "Ritmos (Daniels)", "Easy": "Suave", "Marathon": "Maratón", "Threshold": "Umbral", "Interval": "Series", "Repetition": "Repeticiones",
  "from your {d} of {t}": "según tus {t} en {d}",
  "Race predictor": "Predicción de carreras",
  "Today": "Hoy", "Plan": "Plan", "Progress": "Progreso", "Coach": "Coach", "Settings": "Ajustes",
  "{w} weeks to {r}": "{w} semanas para {r}", "{w} weeks": "{w} semanas", "wk": "sem",
  "Latest change": "Último ajuste", "Your paces": "Tus ritmos",
  "Your effort vs the watch": "Tu esfuerzo vs el reloj", "last 4 weeks": "últimas 4 semanas",
  "You rated {r}/10 on average; heart rate and training effect say {e}. {c} of {n} runs match (±1.5).": "Anotaste {r}/10 en promedio; el pulso y el efecto de entrenamiento dicen {e}. {c} de {n} corridas calzan (±1,5).",
  "You rate runs easier than they were. In intervals, threshold or long runs put 7–8 even when they went well.": "Anotas las corridas más suaves de lo que fueron. En series, umbral o tiradas largas pon 7–8 aunque te hayan salido bien.",
  "You rate runs harder than the watch measured. If it was easy, put 2–3 even if it cost you: that goes in “how did you feel”.": "Anotas más duro de lo que midió el reloj. Si fue suave, pon 2–3 aunque te haya costado: eso va en «cómo te sentiste».",
  "Well calibrated.": "Bien calibrado.", "you": "tú", "watch": "reloj",
  "How to answer on the watch": "Cómo responder en el reloj",
  "Effort (1–10): how hard the session was, in absolute terms. 1–2 very easy, 3–4 easy, 5–6 moderate, 7–8 hard (threshold, intervals, long run), 9–10 all-out.": "Esfuerzo (1–10): qué tan duro fue, en absoluto. 1–2 muy suave, 3–4 suave, 5–6 moderado, 7–8 duro (umbral, series, tirada larga), 9–10 a fondo.",
  "How you felt: how your body responded compared with what you expected for that session. A hard session can feel strong; an easy run that feels weak is an early sign of fatigue.": "Cómo te sentiste: cómo respondió tu cuerpo comparado con lo que esperabas para ese entrenamiento. Una sesión dura puede sentirse fuerte; un trote suave que se siente débil es una señal temprana de fatiga.",
  "very weak": "muy débil", "weak": "débil", "normal": "normal", "strong": "fuerte", "very strong": "muy fuerte",
  "If you raced today": "Si corrieras hoy", "How it is calculated": "Cómo se calcula",
  "following the plan, with today's fitness": "cumpliendo el plan, con tu nivel de hoy",
  "if you get back to your level of {d}": "si recuperas tu nivel de {d}",
  "Finish time by training volume": "Tiempo final según tu volumen de entrenamiento",
  "Quality sessions": "Sesiones de calidad", "Training load and volume": "Carga y volumen",
  "Needs a {h} half marathon by race day.": "Necesitas una media de {h} para el día de la carrera.",
  "if you raced it today, with your current fitness and volume": "si lo corrieras hoy, con tu nivel y volumen actuales",
  "Quality sessions (from the FIT files)": "Sesiones de calidad (de los archivos FIT)",
  "steady": "continuo", "tempo": "tempo", "intervals": "series", "cruise intervals": "series largas", "short intervals": "series cortas", "fartlek": "fartlek", "strides": "rectas",
  "effort": "esfuerzo", "very weak": "muy débil", "weak": "débil", "normal": "normal", "strong": "fuerte", "very strong": "muy fuerte",
  "aerobic decoupling": "desacople aeróbico (pulso vs ritmo, 1.ª vs 2.ª mitad)",
  "time": "tiempo", "pace": "ritmo", "rec": "rec",
  "Last 14 days: effort {r}/10 on average · {w} runs felt weak · from the questions your Forerunner asks after each run.": "Últimos 14 días: esfuerzo promedio {r}/10 · {w} corridas te sentiste débil · de las preguntas que hace tu Forerunner al terminar.",
  "{n} FIT files read (runs since {d} and every race).": "{n} archivos FIT leídos (corridas desde {d} y todas las carreras).",
  "Structured workouts come from the laps your watch marks as work and rest; the rest are found in the speed trace (fartlek, tempo).": "Las series programadas salen de las vueltas que el reloj marca como trabajo y descanso; las demás se detectan en la velocidad segundo a segundo (fartlek, tempo).",
  "Your coach asks": "Tu coach pregunta",
  "On {d} you ran {k} km in {t}; the model expected {p}. Was it a race at full effort?": "El {d} corriste {k} km en {t}; el modelo esperaba {p}. ¿Fue una carrera a fondo?",
  "Yes, all-out": "Sí, a fondo", "No, not all-out": "No, no fue a fondo",
  "Your marathons and how you prepared them": "Tus maratones y cómo los preparaste",
  "km/wk (16 wk)": "km/sem (16 sem)", "long ≥28": "largas ≥28", "fade": "desgaste",
  "The less you prepare, the more you fade: each 10 km/week less in the 16 weeks before adds about {x} to your marathon.": "Mientras menos preparas, más te desgastas: cada 10 km/semana menos en las 16 semanas previas te suma ~{x} al maratón.",
  "Race day ({r})": "Día de carrera ({r})",
  "With the plan ({k} km/week over the last 16 weeks): {a} with today's fitness, {b} with your fitness of {d}.": "Con el plan ({k} km/semana en las 16 semanas previas): {a} con tu nivel de hoy, {b} con tu nivel de {d}.",
  "Goal {g}: you need to be able to run a {h} half marathon by then.": "Meta {g}: para entonces necesitas poder correr una media en {h}.",
  "Finish time by training volume, with today's fitness:": "Tiempo final según volumen de entrenamiento, con tu nivel de hoy:",
  "It updates with every run Garmin syncs.": "Se actualiza con cada corrida que sincroniza Garmin.",
  "today, from your fitness": "hoy, según tu estado actual",
  "Half": "Media", "Marathon (your fade)": "Maratón (con tu desgaste)",
  "From the heart rate and pace of {n} runs in the last 6 weeks, calibrated with {r} of your races.": "Sale del pulso y el ritmo de {n} corridas de las últimas 6 semanas, calibrado con {r} de tus carreras.",
  "Tested on your own races: average error {e} %.": "Probado con tus propias carreras: error promedio de {e} %.",
  "Fitness trend (26 weeks)": "Tu nivel (26 semanas)",
  "Your races used to calibrate": "Carreras que calibran el modelo",
  "predicted": "predicho", "off": "error",
  "For {g} you need about a {h} half marathon (with how you fade over the marathon).": "Para {g} necesitas una media de ~{h} (según cuánto te desgastas tú en el maratón).",
  "from your heart rate and pace in recent runs, calibrated with your races": "según el pulso y el ritmo de tus corridas recientes, calibrado con tus carreras",
  "Max HR {m} · resting {r} (from your watch)": "FC máx {m} · reposo {r} (del reloj)",
  "from your Garmin run of {k} km in {t} on {d}; add a race time if you have a faster one": "según tu carrera de Garmin de {k} km en {t} el {d}; agrega un tiempo de carrera si tienes uno mejor",
  "Add a recent race time to get your paces.": "Agrega un tiempo de carrera reciente para calcular tus ritmos.",
  "Marathon today": "Maratón hoy", "Goal": "Meta", "range of {n} models": "rango de {n} modelos",
  "Your goal needs VDOT {g}; you are at {v} ({d}).": "Tu meta pide VDOT {g}; estás en {v} ({d}).",
  "Last 8 weeks": "Últimas 8 semanas", "km/week on average": "km/semana en promedio",
  "Next long run: at most {k} km": "Próxima tirada larga: máximo {k} km",
  "(10 % over your longest of the last 30 days)": "(10 % sobre la más larga de los últimos 30 días)",
  "Recent runs": "Corridas recientes",
  "load from heart rate (TRIMP)": "carga según frecuencia cardíaca (TRIMP)", "load from minutes (add max and resting HR for TRIMP)": "carga según minutos (agrega FC máx. y en reposo para TRIMP)",
  "Sync Garmin and save your race to see the dashboard.": "Sincroniza Garmin y guarda tu carrera para ver el panel.",
  "Could not open the lab: ": "No se pudo abrir el laboratorio: ",
  "3 · Your plan": "3 · Tu plan", "4 · Your numbers": "4 · Tus números", "Settings: Garmin, race and goal": "Ajustes: Garmin, carrera y meta",
  "Today": "Hoy", "Tomorrow": "Mañana", "This week": "Esta semana", "Season": "Temporada", "Automatic adjustments": "Ajustes automáticos",
  "Rest": "Descanso", "Easy + strides": "Suave + aceleraciones", "Long run": "Tirada larga", "Long run with marathon pace": "Tirada larga con ritmo maratón",
  "Threshold": "Umbral", "Intervals": "Series", "Marathon pace": "Ritmo maratón", "Run": "Corrida", "Race": "Carrera",
  "warm-up": "calentamiento", "cool-down": "enfriamiento", "easy": "suave", "marathon": "maratón", "threshold": "umbral", "interval": "series",
  "{n} × {d} m at {p}, {r} jog between": "{n} × {d} m a {p}, {r} trote entre cada una", "{n} strides of {s} s": "{n} aceleraciones de {s} s",
  "{k} km at {p}": "{k} km a {p}", "{k} km easy": "{k} km suave",
  "done": "hecho", "planned": "plan", "km this week": "km esta semana", "of": "de", "goal pace": "ritmo meta",
  "base": "base", "build": "desarrollo", "specific": "específico", "taper": "afinamiento",
  "peak {k} km/week": "peak {k} km/semana", "weeks": "semanas",
  "Adjusted: HRV low, so easy today": "Ajustado: VFC baja, hoy suave", "Adjusted: resting HR up, so easy today": "Ajustado: FC en reposo alta, hoy suave",
  "Adjusted: accumulated fatigue, so easy": "Ajustado: fatiga acumulada, suave", "Adjusted: HRV slightly low, fewer reps": "Ajustado: VFC algo baja, menos repeticiones",
  "Garmin VO2max": "VO2max de Garmin", "in 8 wk": "en 8 sem.", "Garmin's number reads higher; compare how they move.": "El de Garmin suele marcar más alto; compara cómo se mueven.",
  "Both going up: you are getting fitter.": "Los dos suben: estás en mejor forma.", "Both going down: check rest and volume.": "Los dos bajan: revisa descanso y volumen.", "Both steady.": "Los dos estables.",
  "They disagree: Garmin looks at every run's heart rate, VDOT at your pace and races. Give it a few weeks.": "No coinciden: Garmin mira el pulso de cada corrida y el VDOT tu ritmo y tus carreras. Dale unas semanas.",
  "Adjusted: low recovery, so easy today": "Ajustado: recuperación baja, hoy suave",
  "Recovery low: kept as planned, go by feel": "Recuperación baja: se mantiene, hazla por sensaciones",
  "Recovery came out low{s} this morning, but today's session was already set: it stays, go by feel. It changes only if tomorrow is low too.": "Tu recuperación salió baja{s} esta mañana, pero la sesión de hoy ya estaba fijada: se mantiene, hazla por sensaciones. Solo cambia si mañana también sale baja.", "Adjusted: recovery so-so, fewer reps": "Ajustado: recuperación regular, menos repeticiones",
  "Recovery {s}/100 (sleep, resting HR, Body Battery, stress): hard sessions of the next 2 days became easy.": "Recuperación {s}/100 (sueño, FC en reposo, Body Battery, estrés): las sesiones duras de los próximos 2 días pasaron a suaves.",
  "Recovery {s}/100: a third fewer reps.": "Recuperación {s}/100: un tercio menos de repeticiones.",
  "Last week you ran {r} of {p} km planned: the plan holds the volume instead of piling up.": "La semana pasada corriste {r} de {p} km planificados: el plan mantiene el volumen en vez de acumular.",
  "Your fitness moved from VDOT {a} to {b}: paces updated.": "Tu nivel pasó de VDOT {a} a {b}: ritmos actualizados.",
  "Missed {t} on {d}: not made up, to protect recovery.": "Faltó {t} el {d}: no se recupera, para proteger la recuperación.",
  "HRV is low: hard sessions of the next 2 days became easy.": "VFC baja: las sesiones duras de los próximos 2 días pasaron a suaves.",
  "Resting HR is above your usual: hard sessions of the next 2 days became easy.": "FC en reposo sobre lo habitual: las sesiones duras de los próximos 2 días pasaron a suaves.",
  "Form is {t}: the next hard session became easy.": "Tu frescura está en {t}: la próxima sesión dura pasó a suave.",
  "HRV slightly low: a third fewer reps.": "VFC algo baja: un tercio menos de repeticiones.",
  "{d}: {a} → {b}": "{d}: {a} → {b}",
  "No adjustments yet: the plan adapts after each Garmin sync (every 3 hours).": "Sin ajustes todavía: el plan se adapta tras cada sincronización con Garmin (cada 3 horas).",
  "Preferences": "Preferencias", "Long run day": "Día de tirada larga", "Rest days": "Días de descanso", "Hard days": "Días de calidad",
  "Max km per week (optional)": "Máx. km por semana (opcional)", "Save and rebuild the plan": "Guardar y rehacer el plan",
  "Ask your coach": "Pregúntale a tu coach", "New conversation": "Nueva conversación", "Send": "Enviar", "Thinking…": "Pensando…",
  "e.g. Can I move the long run to Saturday? Is my goal realistic? What if I have a race in March?": "ej. ¿Puedo pasar la larga al sábado? ¿Es realista mi meta? ¿Y si tengo una carrera en marzo?",
  "Claude reads your Garmin numbers and your plan; it can change your plan's preferences, never the numbers themselves.": "Claude lee tus números de Garmin y tu plan; puede cambiar las preferencias del plan, nunca los números.",
  "The plan changed: see the Plan tab.": "El plan cambió: míralo en la pestaña Plan.",
  "Save your race and goal to get a plan.": "Guarda tu carrera y meta para tener un plan.",
  "The plan needs your fitness: sync Garmin or add a race time.": "El plan necesita tu nivel: sincroniza Garmin o agrega un tiempo de carrera.",
  // where paces come from, strides, gym
  "Where these paces come from": "De dónde salen estos ritmos",
  "From your fitness today, not from your goal: VDOT {v} is worked out from the pace and heart rate of your recent runs, calibrated with your own races. Training at goal pace before you have it is how runners get hurt. After every Garmin sync it is worked out again: if you get faster, the paces move by themselves.": "De tu forma de hoy, no de tu meta: el VDOT {v} se calcula con el ritmo y el pulso de tus corridas recientes, calibrado con tus propias carreras. Entrenar a ritmo meta antes de tenerlo es como la gente se lesiona. Tras cada sincronización con Garmin se vuelve a calcular: si vas más rápido, los ritmos se mueven solos.",
  "Your goal marathon pace: {p} /km (shown next to marathon-pace work, so you see the gap).": "Tu ritmo meta de maratón: {p} /km (aparece junto al trabajo a ritmo maratón, para que veas la distancia).",
  "What are strides?": "¿Qué son los strides?",
  "Short accelerations at the end of an easy run: about 20 seconds each, building up to a fast but relaxed pace (around your 5K pace, never all-out), then walk or jog a minute. They train form and economy without tiring you.": "Aceleraciones cortas al final de un trote suave: unos 20 segundos cada una, subiendo hasta un ritmo rápido pero suelto (cerca de tu ritmo de 5K, nunca a fondo), y después caminas o trotas un minuto. Entrenan técnica y economía sin cansarte.",
  "+ gym {m} min": "+ gimnasio {m} min", "after the run": "después de correr",
  "Gym A · legs and core": "Gimnasio A · piernas y core", "Gym B · single leg and hops": "Gimnasio B · una pierna y saltos",
  "Squat or leg press 3×5 heavy · Romanian deadlift 3×6 · Calf raises 3×12 (straight and bent knee) · Plank 3×40 s · Side plank 2×30 s each side": "Sentadilla o prensa 3×5 pesado · Peso muerto rumano 3×6 · Gemelos 3×12 (rodilla recta y flexionada) · Plancha 3×40 s · Plancha lateral 2×30 s por lado",
  "Bulgarian split squat 3×6 each leg · Step-ups 3×8 · Single-leg calf raises 3×10 · Pogo hops 3×20 · Dead bug 3×10": "Sentadilla búlgara 3×6 por pierna · Subidas al cajón 3×8 · Gemelo a una pierna 3×10 · Saltitos (pogo) 3×20 · Dead bug 3×10",
  "Heavy and few reps, stop 2 reps short of failure. Never sore before a key run: in the taper it gets shorter and in race week it stops.": "Pesado y pocas repeticiones, deja 2 en reserva. Nunca adolorido antes de una sesión clave: en el afinamiento se acorta y en la semana de la carrera se deja.",
  "Strength sessions a week": "Sesiones de fuerza por semana", "none": "ninguna",
  "away": "sin correr",
  // days off, calendar
  "Days you cannot run": "Días que no puedes correr", "From": "Desde", "To": "Hasta", "Why (optional)": "Motivo (opcional)", "trip, work…": "viaje, trabajo…",
  "Add": "Agregar", "Remove": "Quitar", "Nothing marked.": "Nada marcado.",
  "Those days become rest, that week gets smaller, and the long run and hard sessions move to the days you have.": "Esos días pasan a descanso, la semana se achica, y la larga y las sesiones duras se mueven a los días que tienes.",
  "Your calendar": "Tu calendario",
  "Paste your Google Calendar's “Secret address in iCal format” (Settings → your calendar → Integrate calendar). The plan reads only the days that block a run: travel (viaje, vuelo, trip…), “sin correr”, or events of 10 hours or more.": "Pega la «Dirección secreta en formato iCal» de tu Google Calendar (Configuración → tu calendario → Integrar el calendario). El plan lee solo los días que impiden correr: viajes (viaje, vuelo, trip…), «sin correr», o eventos de 10 horas o más.",
  "Link calendar": "Conectar calendario", "Unlink": "Desconectar", "Linked": "Conectado", "read": "leído",
  "Ignore": "Ignorar", "Use": "Usar", "ignored": "ignorado", "No blocking days in the next 4 months.": "Sin días bloqueados en los próximos 4 meses.",
  // interview
  "Adapt my plan: interview": "Adaptar mi plan: entrevista",
  "Ten questions from your coach about what the watch cannot know. Then the plan adapts.": "Diez preguntas de tu coach sobre lo que el reloj no sabe. Después el plan se adapta.",
  "Anything in particular? (optional)": "¿Algo en particular? (opcional)", "e.g. I have a trip in March, my knee hurts…": "ej. tengo un viaje en marzo, me molesta la rodilla…",
  "Start": "Empezar", "Preparing your questions…": "Preparando tus preguntas…", "Question {i} of {n}": "Pregunta {i} de {n}",
  "Your answer": "Tu respuesta", "Next": "Siguiente", "Back": "Atrás", "Skip": "Saltar", "Finish and adapt the plan": "Terminar y adaptar el plan",
  "Reading your answers and adapting the plan…": "Leyendo tus respuestas y adaptando el plan…",
  "What your coach understood": "Lo que entendió tu coach", "What the coach knows about you": "Lo que el coach sabe de ti", "Close": "Cerrar",
  "Show my Garmin running summary (km per year, best times) on my public passport": "Mostrar mi resumen de Garmin (km por año, mejores tiempos) en mi pasaporte público",
  "Training data from Garmin Connect, with your permission.": "Datos de entrenamiento de Garmin Connect, con tu permiso.",
  "Privacy: what the app keeps": "Privacidad: qué guarda la app", "Delete all my data": "Borrar todos mis datos", "Yes, delete everything": "Sí, borrar todo",
  "This deletes your runs, sleep, plan, profile, coach chat and Garmin key from the server, unlinks Telegram and signs out your linked phones. It cannot be undone. What is on Stellar stays.": "Esto borra del servidor tus corridas, sueño, plan, perfil, chat con el coach y tu clave de Garmin, desvincula Telegram y cierra la sesión de tus teléfonos vinculados. No se puede deshacer. Lo que está en Stellar se queda.",
  "Your data was deleted.": "Tus datos fueron borrados.",
  "Changed": "Cambió", "gym": "gim", "gym sessions": "gimnasio", "bike": "bici", "swim": "natación", "hike": "trekking", "walks": "caminatas", "mobility": "movilidad", "other sports": "otros deportes",
  "Also counted, last 4 weeks": "También cuenta en la carga, últimas 4 semanas",
  "Adjusted: pain in your check, rest today": "Ajustado: dolor en tu chequeo, hoy descanso", "Adjusted: your check, so easy today": "Ajustado: por tu chequeo, hoy suave", "Adjusted: your check, fewer reps": "Ajustado: por tu chequeo, menos repeticiones",
  "You reported pain in today's check: today became rest.": "Anotaste dolor en el chequeo de hoy: el día quedó como descanso.",
  "Today's check (legs, mood, sleep): today became easy.": "Tu chequeo de hoy (piernas, ánimo, sueño): hoy pasó a suave.",
  "Today's check: a third fewer reps.": "Tu chequeo de hoy: un tercio menos de repeticiones.", "Nothing in the preferences changed.": "No cambió ninguna preferencia.", "Recovery {s}/100": "Recuperación {s}/100",
};
const DOW = lang === "es" ? ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"] : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const t = (k, v = {}) => { let s = lang === "es" ? ES[k] ?? k : k; for (const [a, b] of Object.entries(v)) s = s.split(`{${a}}`).join(String(b)); return s; };
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const pace = (s) => { if (!s) return "–"; s = Math.round(s); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const race = (s) => (s && s < 3600 ? pace(s) : clock(s));
const clock = (s) => { if (!s) return "–"; s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}`; };
const DISTS = [["5k", "5K"], ["10k", "10K"], ["half", lang === "es" ? "Media" : "Half"], ["marathon", lang === "es" ? "Maratón" : "Marathon"]];

let ctx = null, box = null, st = null, busy = false, lastPlan = null, iv = null, ivNotes = [], ivDone = null;

/** ctx: { api(path, body), me(), asOwner(fn(token)) } */
export function labEntry(c) {
  ctx = c;
  const wrap = document.createElement("div");
  wrap.className = "lab";
  wrap.innerHTML = `<div class="lab-head"><span class="label">${t("Training lab")}</span><span class="hint">${t("Your marathon coach on your own Garmin data. Only you see it.")}</span></div>
    <button type="button" class="btn primary" data-lab="open">${t("Open my lab")}</button><p class="hint">${t("One signature proves it is you (nothing is sent to the network).")}</p>`;
  box = wrap;
  if (ctx.me() && labKey()) queueMicrotask(() => wrap.querySelector("[data-lab=open]")?.click());
  wrap.addEventListener("click", click);
  wrap.addEventListener("submit", (e) => { e.preventDefault(); const k = e.target.dataset.form; if (k === "garmin") connectGarmin(e.target); else if (k === "prefs") savePrefs(e.target); else if (k === "chat") ask(e.target); else if (k === "away") addAway(e.target); else if (k === "cal") linkCal(e.target); else if (k === "iv") ivStart(e.target); else if (k === "iv-a") ivNext(e.target); else save(e.target); });
  wrap.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && e.target.name === "q") { e.preventDefault(); e.target.form.requestSubmit(); } });
  return wrap;
}

// a 30-day lab key per device (one signature), so opening the lab does not ask Varial every time
const keyName = () => `rop-lab-${ctx.me()}`;
function labKey() {
  try { const k = JSON.parse(localStorage.getItem(keyName()) ?? "null"); return k && k.expires > Date.now() + 60_000 ? k.key : null; } catch { return null; }
}
const TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; } })();
async function call(path, extra = {}) {
  const address = ctx.me(), k = labKey();
  if (k) {
    try { return await ctx.api(path, { labKey: k, address, tz: TZ, ...extra }); } catch (e) {
      if (e.status !== 401) throw e;
      try { localStorage.removeItem(keyName()); } catch { /* none */ }
    }
  }
  const got = await ctx.asOwner((token) => ctx.api("/api/lab/key", { token, address }));
  try { localStorage.setItem(keyName(), JSON.stringify({ key: got.key, expires: got.expires })); } catch { /* private mode: sign each time */ }
  return ctx.api(path, { labKey: got.key, address, tz: TZ, ...extra });
}

async function click(e) {
  const tb = e.target.closest("[data-labtab]");
  if (tb) { showTab(tb.dataset.labtab === "settings" && !box.querySelector('[data-pane="settings"]').hidden ? labTab() : tb.dataset.labtab); if (tb.dataset.ivOpen) box.querySelector(".lab-iv")?.scrollIntoView({ block: "start", behavior: "smooth" }); return; }
  const b = e.target.closest("[data-lab]");
  if (!b || busy) return;
  const what = b.dataset.lab;
  busy = true; b.disabled = true;
  try {
    if (what === "open") { st = await call("/api/lab/status"); await render(); }
    if (what === "q-yes" || what === "q-no") { await call("/api/lab/race-note", { id: b.dataset.id, allOut: what === "q-yes" }); await render(); }
    if (what === "chat-reset") { await call("/api/lab/chat/reset"); showMsgs([]); }
    if (what === "garmin-off") { b.closest(".lab-step").querySelector(".lab-off").hidden = false; }
    if (what === "garmin-off-no") { b.closest(".lab-off").hidden = true; }
    if (what === "garmin-off-yes") { st = await call("/api/lab/garmin", { apiKey: null }); await render(); }
    if (what === "public") { st.garmin.public = (await call("/api/lab/public", { garmin: !st.garmin.public })).garmin; await render(); }
    if (what === "forget") { b.closest(".lab-step").querySelector(".lab-forget").hidden = false; }
    if (what === "forget-no") { b.closest(".lab-forget").hidden = true; }
    if (what === "forget-yes") { await call("/api/lab/forget"); note(t("Your data was deleted.")); setTimeout(() => location.reload(), 1500); }
    if (what === "sync") { b.textContent = t("Syncing…"); st.garmin = await call("/api/lab/sync", { days: 180 }); await render(); }
    if (what === "away-del") { const pf = lastPlan?.prefs; await call("/api/lab/prefs", { prefs: { away: (pf?.away ?? []).filter((_, i) => i !== Number(b.dataset.i)) } }); await fillPanes(false); }
    if (what === "cal-off") { await call("/api/lab/calendar", { url: null }); await fillPanes(false); }
    if (what === "cal-ignore" || what === "cal-use") { await call("/api/lab/calendar", what === "cal-ignore" ? { ignore: b.dataset.key } : { unignore: b.dataset.key }); await fillPanes(false); }
    if (what === "iv-back") { iv.at = Math.max(0, iv.at - 1); drawIv(); }
    if (what === "iv-skip") { iv.at++; drawIv(); }
    if (what === "iv-opt") { const ta = box.querySelector('[data-form="iv-a"] textarea'); if (ta) { ta.value = b.dataset.v; setTimeout(() => ta.form.requestSubmit()); } }
    if (what === "iv-finish") await ivFinish();
    if (what === "iv-close") { iv = null; drawIv(); }
  } catch (err) {
    note(t("Could not open the lab: ") + t(err.message ?? String(err)));
  } finally { busy = false; b.disabled = false; }
}
const note = (msg) => { let p = box.querySelector(".lab-msg"); if (!p) { p = document.createElement("p"); p.className = "lab-msg"; box.append(p); } p.textContent = msg; };

async function connectGarmin(form) {
  const input = form.elements.apiKey, btn = form.querySelector("button");
  const apiKey = input.value.trim();
  if (!apiKey || busy) return;
  busy = true; btn.disabled = true; btn.textContent = t("Checking with Garmin…");
  try {
    st = await call("/api/lab/garmin", { apiKey });
    input.value = "";
    await render();
    note(t("Garmin accepted your key. Your history is coming in: it can take a few minutes."));
  } catch (err) { note(t(err.message)); btn.disabled = false; btn.textContent = t("Connect Garmin"); }
  finally { busy = false; input.value = ""; }
}

async function save(form) {
  const f = new FormData(form), v = (k) => String(f.get(k) ?? "").trim();
  const profile = {
    race: { name: v("race"), date: v("date") }, goal: v("goal") || null,
    prs: DISTS.map(([d]) => ({ dist: d, time: v(`pr-${d}`), date: v(`prd-${d}`) || null })).filter((p) => p.time),
    hrMax: Number(v("hrMax")) || null, hrRest: Number(v("hrRest")) || null, daysPerWeek: Number(v("days")) || 4, notes: v("notes"),
  };
  try { st.profile = (await call("/api/lab/profile", { profile })).profile; await render(); note(t("Saved.")); } catch (err) { note(err.message); }
}

// ---------- the coach chat (server/coach-chat.mjs) ----------
/** Claude's answers are Markdown-ish: escape everything, then only **bold**, line breaks and "- " lists. */
const md = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").split(/\n+/).map((l) => (/^\s*[-•] /.test(l) ? `<li>${l.replace(/^\s*[-•] /, "")}</li>` : `<p>${l}</p>`)).join("").replace(/(<li>.*?<\/li>)+/g, (m) => `<ul>${m}</ul>`);
function showMsgs(list) {
  const ol = box.querySelector("#labMsgs");
  if (!ol) return;
  ol.innerHTML = list.map((m) => `<li class="from-${m.role === "user" ? "me" : "coach"}">${m.role === "user" ? `<p>${esc(m.text)}</p>` : md(m.text)}</li>`).join("");
  ol.scrollTop = ol.scrollHeight;
}
async function ask(form) {
  const q = form.q.value.trim();
  if (!q || busy) return;
  busy = true;
  const ol = box.querySelector("#labMsgs"), btn = form.querySelector("button.primary");
  ol.insertAdjacentHTML("beforeend", `<li class="from-me"><p>${esc(q)}</p></li><li class="from-coach is-wait"><p>${t("Thinking…")}</p></li>`);
  ol.scrollTop = ol.scrollHeight;
  form.q.value = ""; btn.disabled = true;
  try {
    const r = await call("/api/lab/chat", { message: q, lang });
    const w = ol.querySelector(".is-wait"); w.classList.remove("is-wait"); w.innerHTML = md(r.reply) + (r.plan ? `<p class="hint">${t("The plan changed: see the Plan tab.")}</p>` : "");
    if (r.plan) await fillPanes(false);
  } catch (err) {
    const w = ol.querySelector(".is-wait"); if (w) { w.classList.remove("is-wait"); w.innerHTML = `<p class="lab-warn">${esc(t(err.message))}</p>`; }
    form.q.value = q;
  } finally { busy = false; btn.disabled = false; ol.scrollTop = ol.scrollHeight; }
}

async function addAway(form) {
  const f = new FormData(form), from = String(f.get("from") ?? ""), to = String(f.get("to") ?? "") || from;
  if (!from) return;
  const away = [...(lastPlan?.prefs?.away ?? []), { from, to: to < from ? from : to, why: String(f.get("why") ?? "").trim() }];
  try { await call("/api/lab/prefs", { prefs: { away } }); await fillPanes(false); note(t("Saved.")); } catch (err) { note(err.message); }
}
async function linkCal(form) {
  try { await call("/api/lab/calendar", { url: form.url.value.trim() }); form.url.value = ""; await fillPanes(false); } catch (err) { note(err.message); }
}

// ---------- the interview (server/coach-chat.mjs): ~10 questions, then the plan adapts ----------
function ivCard() {
  if (ivDone) return `<div class="lab-card lab-iv"><span class="label">${t("What your coach understood")}</span>${md(ivDone.summary)}
    ${ivDone.notes?.length ? `<details class="lab-what"><summary>${t("What the coach knows about you")}</summary><ul>${ivDone.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></details>` : ""}
    <button type="button" class="btn link" data-lab="iv-close">${t("Close")}</button></div>`;
  if (!iv) return `<div class="lab-card lab-iv"><span class="label">${t("Adapt my plan: interview")}</span><p class="hint">${t("Ten questions from your coach about what the watch cannot know. Then the plan adapts.")}</p>
    <form class="lab-form" data-form="iv"><label>${t("Anything in particular? (optional)")}<input name="focus" maxlength="300" placeholder="${t("e.g. I have a trip in March, my knee hurts…")}"></label><button class="btn primary">${t("Start")}</button></form>
    ${ivNotes.length ? `<details class="lab-what"><summary>${t("What the coach knows about you")}</summary><ul>${ivNotes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></details>` : ""}</div>`;
  const n = iv.questions.length;
  if (iv.at >= n) return `<div class="lab-card lab-iv"><span class="label">${t("Adapt my plan: interview")}</span>
    <ol class="lab-iv-sum">${iv.questions.map((q) => `<li><b>${esc(q.q)}</b><span>${esc(iv.answers[q.id] || "–")}</span></li>`).join("")}</ol>
    <div class="lab-ask-row"><button type="button" class="btn" data-lab="iv-back">${t("Back")}</button><button type="button" class="btn primary" data-lab="iv-finish">${t("Finish and adapt the plan")}</button></div></div>`;
  const q = iv.questions[iv.at];
  return `<div class="lab-card lab-iv"><span class="label">${t("Question {i} of {n}", { i: iv.at + 1, n })}</span>
    <div class="lab-iv-bar"><i style="width:${Math.round((100 * iv.at) / n)}%"></i></div>
    ${iv.at === 0 && iv.intro ? `<p class="hint">${esc(iv.intro)}</p>` : ""}
    <b class="lab-iv-q">${esc(q.q)}</b><small class="hint">${esc(q.why)}</small>
    ${q.options?.length ? `<div class="lab-iv-opts">${q.options.map((o) => `<button type="button" class="btn sm" data-lab="iv-opt" data-v="${esc(o)}">${esc(o)}</button>`).join("")}</div>` : ""}
    <form class="lab-form" data-form="iv-a"><textarea name="a" rows="3" maxlength="1000" placeholder="${t("Your answer")}">${esc(iv.answers[q.id] ?? "")}</textarea>
      <div class="lab-ask-row">${iv.at ? `<button type="button" class="btn link" data-lab="iv-back">${t("Back")}</button>` : ""}<button type="button" class="btn link" data-lab="iv-skip">${t("Skip")}</button><button class="btn primary">${t("Next")}</button></div></form></div>`;
}
function drawIv() {
  const el = box.querySelector(".lab-iv");
  if (!el) return;
  el.outerHTML = ivCard();
  box.querySelector('[data-form="iv-a"] textarea')?.focus({ preventScroll: true });
}
async function ivStart(form) {
  if (busy) return;
  busy = true;
  const el = box.querySelector(".lab-iv");
  el.innerHTML = `<p class="hint">${t("Preparing your questions…")}</p>`;
  try { const r = await call("/api/lab/interview/start", { focus: form.focus?.value ?? "" }); iv = { ...r.interview, at: 0 }; ivDone = null; }
  catch (err) { note(err.message); }
  finally { busy = false; drawIv(); }
}
async function ivNext(form) {
  if (busy || !iv) return;
  const q = iv.questions[iv.at], a = form.a.value.trim();
  busy = true;
  try { if (a) iv = { ...(await call("/api/lab/interview/answer", { id: q.id, answer: a })).interview, at: iv.at + 1 }; else iv.at++; }
  catch (err) { note(err.message); }
  finally { busy = false; drawIv(); }
}
async function ivFinish() {
  const el = box.querySelector(".lab-iv");
  el.innerHTML = `<p class="hint">${t("Reading your answers and adapting the plan…")}</p>`;
  try { const r = await call("/api/lab/interview/finish"); ivDone = r; iv = null; ivNotes = r.notes ?? []; await fillPanes(false); }
  catch (err) { note(err.message); drawIv(); }
}

async function savePrefs(form) {
  const f = new FormData(form), nums = (k) => f.getAll(k).map(Number);
  const prefs = { longDay: Number(f.get("longDay")), restDays: nums("rest"), qualityDays: nums("hard"), maxKm: Number(f.get("maxKm")) || null, strength: Number(f.get("strength")) };
  try { await call("/api/lab/prefs", { prefs }); await render(); note(t("Saved.")); } catch (err) { note(err.message); }
}

async function render() {
  const g = st.garmin, p = st.profile;
  const when = g.lastSync ? new Date(g.lastSync).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }) : null;
  const off = g.own ? `<button type="button" class="btn link" data-lab="garmin-off">${t("Disconnect Garmin")}</button>
      <div class="lab-off" hidden><p>${t("Disconnect? Your runs stay; the lab stops syncing.")}</p>
      <button type="button" class="btn" data-lab="garmin-off-yes">${t("Yes, disconnect")}</button> <button type="button" class="btn link" data-lab="garmin-off-no">${t("Cancel")}</button></div>
      <p class="hint"><a href="/privacidad" target="_blank" rel="noopener">${t("Privacy: what the app keeps")}</a> · <button type="button" class="btn link" data-lab="forget">${t("Delete all my data")}</button></p>
      <div class="lab-forget" hidden><p class="lab-warn">${t("This deletes your runs, sleep, plan, profile, coach chat and Garmin key from the server, unlinks Telegram and signs out your linked phones. It cannot be undone. What is on Stellar stays.")}</p>
      <button type="button" class="btn" data-lab="forget-yes">${t("Yes, delete everything")}</button> <button type="button" class="btn link" data-lab="forget-no">${t("Cancel")}</button></div>` : "";
  const garmin = `<section class="lab-step"><h3>${t("1 · Garmin")}</h3>
    ${g.configured ? `<p>${when ? `${t("Last sync")}: <b>${esc(when)}</b> · ${t("{r} runs · {d} days of sleep and HRV", { r: g.counts.runs, d: g.counts.days })}` : t("Never synced")}</p>
      ${g.error ? `<p class="lab-warn">${esc(g.error)}</p>` : ""}
      ${g.own ? `<p class="hint">${t("The key expires on the date you chose in Garmin: create a new one then and paste it here.")}</p>` : ""}
      <button type="button" class="btn" data-lab="sync">${t("Sync Garmin")}</button>${off}
      <p class="hint"><label class="lab-public"><input type="checkbox" data-lab="public" ${g.public ? "checked" : ""}> ${t("Show my Garmin running summary (km per year, best times) on my public passport")}</label></p>
      <p class="hint lab-garmin-attr">${t("Training data from Garmin Connect, with your permission.")}</p>`
    : g.own ? `<p class="lab-warn">${t("Connect your Garmin: your own key, only for your data.")}</p><ol class="lab-howto">
      <li>${t("Open Garmin Connect on the web (link below) and sign in.")}</li>
      <li>${t("Choose “Create key”, accept Garmin's terms and pick one year.")}</li>
      <li>${t("Copy the key (Garmin shows it only once) and paste it here.")}</li></ol>
      <a class="btn sm" href="https://connect.garmin.com/app/settings/personalApiToken" target="_blank" rel="noopener">${t("Open Garmin Connect ↗")}</a>
      <form class="lab-form" data-form="garmin"><label>${t("Your Garmin key")}<input name="apiKey" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" required minlength="16" maxlength="512"></label>
      <button class="btn primary">${t("Connect Garmin")}</button></form>
      <p class="hint">${t("It is kept encrypted on the server and only used to read your own runs, sleep and HRV. You can disconnect it here or delete it in Garmin Connect at any time.")}</p>`
    : `<p class="lab-warn">${t("Garmin is not connected yet.")}</p><ol class="lab-howto"><li>${t("In Garmin Connect (web), open Settings → Personal API, choose “Create key”, accept the terms and pick one year.")}</li>
      <li>${t("Save the key on the server as GARMIN_PERSONAL_API_KEY (never paste it in a chat). Then press Sync.")}</li></ol>
      <a class="btn sm" href="https://connect.garmin.com/app/settings/personalApiToken" target="_blank" rel="noopener">${t("Open Garmin Connect ↗")}</a>
      <button type="button" class="btn" data-lab="sync">${t("Sync Garmin")}</button>`}</section>`;
  box.closest("#coachSec")?.classList.toggle("has-lab", !!g.configured);
  const pr = (d) => p?.prs?.find((x) => x.dist === d) ?? {};
  const profile = `<section class="lab-step"><h3>${t("2 · Race and goal")}</h3><form class="lab-form">
    <label>${t("Race")}<input name="race" value="${esc(p?.race?.name ?? "")}" placeholder="${t("e.g. Santiago Marathon")}" maxlength="60"></label>
    <label>${t("Date")}<input name="date" type="date" required value="${esc(p?.race?.date ?? "")}"></label>
    <label>${t("Goal time")}<input name="goal" placeholder="3:30:00" pattern="\\d{1,2}:[0-5]\\d:[0-5]\\d" value="${esc(p?.goal ?? "")}"></label>
    <fieldset><legend>${t("Best recent times")}</legend>${DISTS.map(([d, name]) => `<div class="lab-pr"><span>${name}</span>
      <input name="pr-${d}" placeholder="${d === "5k" ? "22:30" : d === "10k" ? "47:00" : d === "half" ? "1:45:00" : "3:45:00"}" value="${esc(pr(d).time ?? "")}" aria-label="${name}">
      <input name="prd-${d}" type="date" value="${esc(pr(d).date ?? "")}" aria-label="${t("Date")}"></div>`).join("")}</fieldset>
    <div class="lab-row"><label>${t("Max HR")}<input name="hrMax" type="number" min="120" max="230" value="${esc(p?.hrMax ?? "")}"></label>
      <label>${t("Resting HR")}<input name="hrRest" type="number" min="25" max="110" value="${esc(p?.hrRest ?? "")}"></label>
      <label>${t("Days per week")}<input name="days" type="number" min="2" max="7" value="${esc(p?.daysPerWeek ?? 4)}"></label></div>
    <label>${t("Notes for the coach")}<textarea name="notes" maxlength="400" rows="2" placeholder="${t("injuries, schedule, terrain…")}">${esc(p?.notes ?? "")}</textarea></label>
    <button class="btn primary">${t("Save")}</button></form></section>`;
  const ready = p && g.counts.runs;
  if (!ready) {
    box.innerHTML = `<div class="lab-head"><span class="label">${t("Training lab")}</span><span class="hint">${t("Your marathon coach on your own Garmin data. Only you see it.")}</span></div>${garmin}${profile}
      <p class="hint">${t("Sync Garmin and save your race to see the dashboard.")}</p>`;
    return;
  }
  const tab = labTab();
  box.innerHTML = `<div class="lab-top"><nav class="lab-tabs" role="tablist">${TABS.map(([k, label]) => `<button type="button" role="tab" data-labtab="${k}" aria-selected="${k === tab}">${t(label)}</button>`).join("")}</nav>
      <button type="button" class="btn link lab-gear" data-labtab="settings" aria-label="${t("Settings")}" title="${t("Settings: Garmin, race and goal")}">⚙</button></div>
    <div class="lab-pane" data-pane="today"${tab === "today" ? "" : " hidden"}><p class="hint">…</p></div>
    <div class="lab-pane" data-pane="plan"${tab === "plan" ? "" : " hidden"}><p class="hint">…</p></div>
    <div class="lab-pane" data-pane="progress"${tab === "progress" ? "" : " hidden"}><p class="hint">…</p></div>
    <div class="lab-pane" data-pane="coach"${tab === "coach" ? "" : " hidden"}><div class="lab-chat" id="labChat"><ol class="lab-msgs" id="labMsgs"></ol>
      <form class="lab-ask" data-form="chat"><textarea name="q" rows="2" maxlength="2000" placeholder="${t("e.g. Can I move the long run to Saturday? Is my goal realistic? What if I have a race in March?")}"></textarea>
      <div class="lab-ask-row"><button class="btn primary">${t("Send")}</button><button type="button" class="btn link" data-lab="chat-reset">${t("New conversation")}</button></div></form>
      <p class="hint">${t("Claude reads your Garmin numbers and your plan; it can change your plan's preferences, never the numbers themselves.")}</p></div></div>
    <div class="lab-pane" data-pane="settings"${tab === "settings" ? "" : " hidden"}>${garmin}${profile}</div>`;
  await fillPanes(true);
}

async function fillPanes(withChat) {
  const pane = (k) => box.querySelector(`[data-pane="${k}"]`);
  const [stR, plR, chR] = await Promise.allSettled([call("/api/lab/state"), call("/api/lab/plan"), withChat ? call("/api/lab/chat/history") : null]);
  if (withChat && chR.status === "fulfilled") showMsgs(chR.value.messages);
  const warn = (r) => `<p class="lab-warn">${esc(r.reason?.message)}</p>`;
  const s = stR.status === "fulfilled" ? stR.value : null, o = plR.status === "fulfilled" ? plR.value : null;
  const parts = o ? planParts(o) : null;
  lastPlan = o;
  if (!iv) { const r = await call("/api/lab/interview").catch(() => null); ivNotes = r?.notes ?? []; if (r?.interview && !r.interview.done) iv = { ...r.interview, at: Math.min(Object.keys(r.interview.answers ?? {}).length, r.interview.questions.length) }; }
  pane("today").innerHTML = s && parts ? todayView(s, parts) : warn(s ? plR : stR);
  pane("plan").innerHTML = parts ? (parts.empty ?? `${ivCard()}${parts.week}${s ? pacesCard(s, o.plan) : ""}${parts.season}${parts.log}${parts.away}${parts.prefs}`) : warn(plR);
  pane("progress").innerHTML = s ? progressView(s) : warn(stR);
}

const TABS = [["today", "Today"], ["plan", "Plan"], ["progress", "Progress"], ["coach", "Coach"]];
function labTab() { try { const k = localStorage.getItem("rop-lab-tab"); if (TABS.some(([x]) => x === k)) return k; } catch { /* fine */ } return "today"; }
function showTab(k) {
  box.querySelectorAll("[data-pane]").forEach((p) => { p.hidden = p.dataset.pane !== k; });
  box.querySelectorAll(".lab-tabs [data-labtab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.labtab === k)));
  if (k !== "settings") try { localStorage.setItem("rop-lab-tab", k); } catch { /* fine */ }
  if (k === "coach") box.querySelector('[data-form="chat"] textarea')?.focus({ preventScroll: true });
}

// ---------- the adaptive plan (server/coach-plan.mjs) ----------
const dayName = (d) => DOW[new Date(`${d}T00:00:00Z`).getUTCDay()];
const dm = (d) => `${dayName(d)} ${Number(d.slice(8))}`;
const PACE = (pl, k) => (k === "easy" ? `${pace(pl.paces.easy[0])}–${pace(pl.paces.easy[1])}` : pace(pl.paces[k]));
function steps(pl, d) {
  return (d.steps ?? []).map((x) => {
    if (x.kind === "warmup") return `${x.km} km ${t("warm-up")}`;
    if (x.kind === "cooldown") return `${x.km} km ${t("cool-down")}`;
    if (x.kind === "reps") return t("{n} × {d} m at {p}, {r} jog between", { n: x.n, d: x.distM, p: PACE(pl, x.pace) + "/km", r: x.restS >= 120 ? `${x.restS / 60} min` : `${x.restS} s` });
    if (x.kind === "strides") return t("{n} strides of {s} s", { n: x.n, s: x.sec });
    // an easy day shows the same range as its headline: a day already run keeps its morning paces (d.pace), not today's
    if (x.kind === "run") return x.pace === "easy" ? t("{k} km easy", { k: x.km }) + ` (${d.type === "easy" && d.pace ? `${pace(d.pace[0])}–${pace(d.pace[1])}` : PACE(pl, "easy")}/km)` : t("{k} km at {p}", { k: x.km, p: `${PACE(pl, x.pace)}/km (${t(x.pace)})` }) + (x.pace === "marathon" && pl.goalPaceS ? ` · ${t("goal pace")} ${pace(pl.goalPaceS)}` : "");
    if (x.kind === "race") return `${x.km} km`;
    return "";
  }).filter(Boolean);
}
const ADAPT = { "hrv-red": "Adjusted: HRV low, so easy today", "rhr-up": "Adjusted: resting HR up, so easy today", fatigue: "Adjusted: accumulated fatigue, so easy", "hrv-amber": "Adjusted: HRV slightly low, fewer reps", "recovery-red": "Adjusted: low recovery, so easy today", "recovery-amber": "Adjusted: recovery so-so, fewer reps", "check-pain": "Adjusted: pain in your check, rest today", "check-easy": "Adjusted: your check, so easy today", "check-trim": "Adjusted: your check, fewer reps" };
function reasonText(r) {
  if (r.code === "short-week") return t("Last week you ran {r} of {p} km planned: the plan holds the volume instead of piling up.", { r: r.ran, p: r.planned });
  if (r.code === "fitness") return t("Your fitness moved from VDOT {a} to {b}: paces updated.", { a: r.from, b: r.to });
  if (r.code === "missed") return t("Missed {t} on {d}: not made up, to protect recovery.", { t: t(TYPE[r.type] ?? r.type), d: dm(r.date) });
  if (r.code === "hrv-red") return t("HRV is low: hard sessions of the next 2 days became easy.");
  if (r.code === "rhr-up") return t("Resting HR is above your usual: hard sessions of the next 2 days became easy.");
  if (r.code === "fatigue") return t("Form is {t}: the next hard session became easy.", { t: r.tsb });
  if (r.code === "hrv-amber") return t("HRV slightly low: a third fewer reps.");
  if (r.code === "recovery-red") return t("Recovery {s}/100 (sleep, resting HR, Body Battery, stress): hard sessions of the next 2 days became easy.", { s: r.score });
  if (r.code === "recovery-amber") return t("Recovery {s}/100: a third fewer reps.", { s: r.score });
  if (r.code === "held") return t("Recovery came out low{s} this morning, but today's session was already set: it stays, go by feel. It changes only if tomorrow is low too.", { s: r.score != null ? ` (${r.score}/100)` : "" });
  if (r.code === "check-pain") return t("You reported pain in today's check: today became rest.");
  if (r.code === "check-easy") return t("Today's check (legs, mood, sleep): today became easy.");
  if (r.code === "check-trim") return t("Today's check: a third fewer reps.");
  return r.code;
}
const SPORT = { strength: "gym sessions", bike: "bike", swim: "swim", hike: "hike", walk: "walks", mobility: "mobility", other: "other sports" };
const TYPE = { long: "Long run", threshold: "Threshold", intervals: "Intervals", marathon: "Marathon pace", easy: "Easy", rest: "Rest", race: "Race", run: "Run" };
function sessionCard(pl, d, label) {
  if (!d) return "";
  const st = steps(pl, d);
  return `<div class="lab-card lab-session is-${esc(d.type)}"><span class="label">${esc(label)} · ${esc(dm(d.date))}</span>
    <b>${esc(t(d.title ?? TYPE[d.type] ?? d.type))}${d.km ? ` · ${esc(d.km)} km` : ""}</b>
    ${d.pace ? `<span class="lab-pace">${pace(d.pace[0])}–${pace(d.pace[1])} /km</span>` : ""}
    ${st.length > 1 || d.type !== "easy" ? `<ul class="lab-steps">${st.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    ${d.adapted ? `<small class="lab-adapted">${esc(t(ADAPT[d.adapted] ?? d.adapted))}</small>` : ""}
    ${d.caution && !d.adapted ? `<small class="lab-adapted">${t("Recovery low: kept as planned, go by feel")}</small>` : ""}
    ${d.away ? `<small class="lab-adapted">${t("away")}: ${esc(d.away)}</small>` : ""}
    ${d.steps?.some((x) => x.kind === "strides") ? `<details class="lab-what"><summary>${t("What are strides?")}</summary><p>${t("Short accelerations at the end of an easy run: about 20 seconds each, building up to a fast but relaxed pace (around your 5K pace, never all-out), then walk or jog a minute. They train form and economy without tiring you.")}</p></details>` : ""}
    ${d.gym ? gymCard(d.gym) : ""}
    ${d.doneKm > 0 ? `<small class="lab-done">✓ ${esc(d.doneKm)} km ${t("done")}</small>` : ""}</div>`;
}
function gymCard(g) {
  const a = g.kind !== "B";
  return `<details class="lab-what lab-gym"><summary>${esc(t("+ gym {m} min", { m: g.min }))}${g.done ? ` ✓ ${t("done")}` : ""}${g.after ? ` · ${t("after the run")}` : ""} · ${t(a ? "Gym A · legs and core" : "Gym B · single leg and hops")}</summary>
    <p>${t(a ? "Squat or leg press 3×5 heavy · Romanian deadlift 3×6 · Calf raises 3×12 (straight and bent knee) · Plank 3×40 s · Side plank 2×30 s each side" : "Bulgarian split squat 3×6 each leg · Step-ups 3×8 · Single-leg calf raises 3×10 · Pogo hops 3×20 · Dead bug 3×10")}</p>
    <p class="hint">${t("Heavy and few reps, stop 2 reps short of failure. Never sore before a key run: in the taper it gets shorter and in race week it stops.")}</p></details>`;
}
function planParts(o) {
  const pl = o.plan, v = o.view;
  if (!pl) return { empty: `<p class="hint">${t(st?.profile ? "The plan needs your fitness: sync Garmin or add a race time." : "Save your race and goal to get a plan.")}</p>` };
  const today = v.today?.date;
  const wk = v.week;
  const week = `<div class="lab-card"><span class="label">${t("This week")} · ${t(wk.phase)}</span>
    <b>${esc(wk.doneKm)} <small>${t("of")} ${esc(wk.plannedKm)} ${t("km this week")}</small></b>
    <ul class="lab-week">${wk.days.map((d) => `<li class="${d.date === today ? "is-today" : ""}${d.doneKm > 0 ? " is-done" : ""}${d.adapted ? " is-adapted" : ""}">
      <span>${esc(dm(d.date))}</span><span>${esc(d.away ? t("away") : t(d.title ?? TYPE[d.type] ?? d.type))}${d.gym ? ` <em class="lab-gymtag">+${t("gym")}${d.gym.done ? " ✓" : ""}</em>` : ""}</span><span>${d.km ? `${esc(d.km)} km` : "–"}</span><span>${d.doneKm > 0 ? `✓ ${esc(d.doneKm)}` : d.past ? "" : ""}</span></li>`).join("")}</ul></div>`;
  const max = Math.max(...pl.weeks.map((w) => w.targetKm));
  const season = `<div class="lab-card"><span class="label">${t("Season")} · ${t("peak {k} km/week", { k: pl.peakKm })} · ${esc(pl.weeks.length)} ${t("weeks")}</span>
    <div class="lab-season" role="img" aria-label="${pl.weeks.map((w) => w.targetKm).join(", ")} km">${pl.weeks.map((w) => `<i class="ph-${esc(w.phase)}${w.start === wk.start ? " is-now" : ""}" style="height:${Math.max(4, (w.targetKm / max) * 100)}%" title="${esc(w.start)} · ${esc(w.targetKm)} km · ${esc(t(w.phase))}"></i>`).join("")}</div>
    <div class="lab-legend">${["base", "build", "specific", "taper"].map((p) => `<span class="ph-${p}"><i></i>${t(p)}</span>`).join("")}</div></div>`;
  // a change that leaves the day as it was (same type, same km) is noise: only real changes are listed
  const same = (c) => c.from.type === c.to.type && (c.from.km ?? 0) === (c.to.km ?? 0);
  const logs = (o.log ?? []).map((e) => ({ ...e, changes: e.changes.filter((c) => !same(c)) })).filter((e) => e.reasons.length || e.changes.length);
  const log = logs.length ? `<ul class="lab-log">${logs.map((e) => `<li><span>${esc(dm(e.day))}</span><div>${e.reasons.map((r) => `<p>${esc(reasonText(r))}</p>`).join("")}${e.changes.slice(0, 4).map((c) => `<p class="hint">${esc(t("{d}: {a} → {b}", { d: dm(c.date), a: `${t(TYPE[c.from.type] ?? c.from.type)} ${c.from.km ?? 0} km`, b: `${t(TYPE[c.to.type] ?? c.to.type)} ${c.to.km ?? 0} km` }))}</p>`).join("")}</div></li>`).join("")}</ul>`
    : `<p class="hint">${t("No adjustments yet: the plan adapts after each Garmin sync (every 3 hours).")}</p>`;
  const pf = o.prefs;
  const dayOpts = (sel) => DOW.map((n, i) => `<option value="${i}"${sel === i ? " selected" : ""}>${n}</option>`).join("");
  const checks = (name, arr) => DOW.map((n, i) => `<label class="lab-chk"><input type="checkbox" name="${name}" value="${i}"${arr.includes(i) ? " checked" : ""}>${n}</label>`).join("");
  const prefs = `<details class="lab-settings"><summary>${t("Preferences")}</summary><form class="lab-form" data-form="prefs">
    <label>${t("Long run day")}<select name="longDay">${dayOpts(pf.longDay)}</select></label>
    <fieldset><legend>${t("Rest days")}</legend><div class="lab-chks">${checks("rest", pf.restDays)}</div></fieldset>
    <fieldset><legend>${t("Hard days")}</legend><div class="lab-chks">${checks("hard", pf.qualityDays)}</div></fieldset>
    <label>${t("Max km per week (optional)")}<input name="maxKm" type="number" min="20" max="200" value="${esc(pf.maxKm ?? "")}"></label>
    <label>${t("Strength sessions a week")}<select name="strength">${[0, 1, 2, 3].map((n) => `<option value="${n}"${(pf.strength ?? 2) === n ? " selected" : ""}>${n || t("none")}</option>`).join("")}</select></label>
    <button class="btn primary">${t("Save and rebuild the plan")}</button></form></details>`;
  const cal = o.calendar ?? { linked: false, blocks: [] };
  const fmt = (a) => (a.from === a.to ? dm(a.from) : `${dm(a.from)} – ${dm(a.to)}`);
  const away = `<div class="lab-card"><span class="label">${t("Days you cannot run")}</span>
    ${pf.away?.length ? `<ul class="lab-away">${pf.away.map((a, i) => `<li><span>${esc(fmt(a))}</span><span>${esc(a.why)}</span><button type="button" class="btn link" data-lab="away-del" data-i="${i}">${t("Remove")}</button></li>`).join("")}</ul>` : `<p class="hint">${t("Nothing marked.")}</p>`}
    <form class="lab-form lab-row" data-form="away"><label>${t("From")}<input name="from" type="date" required></label><label>${t("To")}<input name="to" type="date"></label>
      <label>${t("Why (optional)")}<input name="why" maxlength="80" placeholder="${t("trip, work…")}"></label><button class="btn">${t("Add")}</button></form>
    <small>${t("Those days become rest, that week gets smaller, and the long run and hard sessions move to the days you have.")}</small>
    <span class="label lab-cal-h">${t("Your calendar")}</span>
    ${cal.linked ? `<p>${t("Linked")}: <code>${esc(cal.where)}</code>${cal.at ? ` · ${t("read")} ${esc(new Date(cal.at).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" }))}` : ""} <button type="button" class="btn link" data-lab="cal-off">${t("Unlink")}</button></p>
      ${cal.error ? `<p class="lab-warn">${esc(cal.error)}</p>` : ""}
      ${cal.blocks.length ? `<ul class="lab-away">${cal.blocks.map((b) => `<li class="${b.ignored ? "is-off" : ""}"><span>${esc(fmt(b))}</span><span>${esc(b.why)}${b.ignored ? ` · ${t("ignored")}` : ""}</span><button type="button" class="btn link" data-lab="${b.ignored ? "cal-use" : "cal-ignore"}" data-key="${esc(b.key)}">${t(b.ignored ? "Use" : "Ignore")}</button></li>`).join("")}</ul>` : `<p class="hint">${t("No blocking days in the next 4 months.")}</p>`}`
    : `<form class="lab-form" data-form="cal"><label><input name="url" type="url" required placeholder="https://calendar.google.com/calendar/ical/…/basic.ics" autocomplete="off"></label><button class="btn">${t("Link calendar")}</button></form>`}
    <small>${t("Paste your Google Calendar's “Secret address in iCal format” (Settings → your calendar → Integrate calendar). The plan reads only the days that block a run: travel (viaje, vuelo, trip…), “sin correr”, or events of 10 hours or more.")}</small></div>`;
  return {
    sessions: `<div class="lab-grid">${sessionCard(pl, v.today, t("Today"))}${sessionCard(pl, v.tomorrow, t("Tomorrow"))}</div>`,
    weekBar: `<div class="lab-progress"><span>${t("This week")} · <b>${esc(wk.doneKm)}</b> ${t("of")} ${esc(wk.plannedKm)} km</span><i style="width:${Math.min(100, Math.round((wk.doneKm / Math.max(1, wk.plannedKm)) * 100))}%"></i></div>`,
    week, season, prefs, away,
    log: `<div class="lab-card"><span class="label">${t("Automatic adjustments")}</span>${log}</div>`,
    lastReason: o.log?.[0]?.reasons?.[0] ? reasonText(o.log[0].reasons[0]) : null,
  };
}

/** Today: what to run, whether to run it hard, and one thing the coach wants to know. Nothing else. */
function todayView(s, p) {
  // the recovery score (sleep, resting HR, Body Battery, stress) as on Telegram; HRV alone only when there is no score
  const r = s.readiness, rec = r.recovery?.score != null ? r.recovery : null, hrv = rec?.status ?? r.hrv?.status ?? "unknown";
  const advice = { green: "Train as planned.", amber: "Keep it easy today.", red: "Rest or very easy.", unknown: "Needs 14 days of HRV from the watch." }[hrv];
  const chip = rec ? `${t("Recovery {s}/100", { s: esc(rec.score) })} · ${t(advice)}` : `${t(advice)}${r.rhr ? ` · ${t("resting HR")} ${esc(r.rhr)}` : ""}`;
  return `${p.empty ?? p.sessions}
    <div class="lab-strip">
      <span class="lab-chip is-${hrv}" title="${t("Readiness")}"><i></i>${chip}</span>
      ${s.race ? `<span class="lab-chip">${t("{w} weeks to {r}", { w: Math.floor(s.race.weeks), r: esc(s.race.name) })}</span>` : ""}
    </div>
    ${p.weekBar ?? ""}
    ${p.lastReason ? `<p class="hint lab-why">${t("Latest change")}: ${esc(p.lastReason)}</p>` : ""}
    ${questionsCard(s)}
    <button type="button" class="btn lab-askbtn" data-labtab="coach">${t("Ask your coach")} →</button>
    <button type="button" class="btn link lab-askbtn" data-labtab="plan" data-iv-open="1">${t("Adapt my plan: interview")} →</button>`;
}

function questionsCard(s) {
  const q = s.questions ?? [];
  if (!q.length) return "";
  const x = q[0];
  return `<div class="lab-card lab-ask-card"><span class="label">${t("Your coach asks")}${q.length > 1 ? ` · 1/${q.length}` : ""}</span>
    <p>${t("On {d} you ran {k} km in {t}; the model expected {p}. Was it a race at full effort?", { d: esc(x.date), k: esc(x.km), t: esc(x.time), p: esc(x.predicted) })}</p>
    <div class="lab-ask-row"><button type="button" class="btn primary" data-lab="q-yes" data-id="${esc(x.id)}">${t("Yes, all-out")}</button><button type="button" class="btn" data-lab="q-no" data-id="${esc(x.id)}">${t("No, not all-out")}</button></div></div>`;
}

function marathonCard(s) {
  const fa = s.fitness?.fade, pr = s.fitness?.projection;
  if (!fa?.marathons?.length) return "";
  const per10 = Math.abs(fa.slope) * 10; // Δk per 10 km/week
  const ex = pr?.kAt?.length ? Math.abs(pr.kAt[0].s - pr.kAt[1].s) : null; // seconds per 10 km/week, with today's fitness
  return `<div class="lab-card">
    <div class="lab-tablewrap"><table class="lab-table"><thead><tr><th></th><th>${t("Marathon")}</th><th>${t("km/wk (16 wk)")}</th><th>${t("long ≥28")}</th><th>${t("fade")}</th></tr></thead><tbody>
    ${fa.marathons.map((m) => `<tr><td>${esc(m.date)}</td><td><b>${esc(m.time)}</b></td><td>${esc(m.block.meanKm)}</td><td>${esc(m.block.longRuns)}</td><td>${m.k ? esc(m.k) : "–"}</td></tr>`).join("")}</tbody></table></div>
    ${ex && per10 ? `<small>${t("The less you prepare, the more you fade: each 10 km/week less in the 16 weeks before adds about {x} to your marathon.", { x: `${Math.round(ex / 60)} min` })}</small>` : ""}
    </div>`;
}

/** The one number that matters: race day, as things stand, and what the goal needs. */
function raceDayCard(s) {
  const pr = s.fitness?.projection;
  if (!pr || !s.race) return "";
  return `<div class="lab-card lab-hero"><span class="label">${t("Race day ({r})", { r: esc(s.race.name) })} · ${t("{w} weeks", { w: Math.floor(s.race.weeks) })}</span>
    <div class="lab-hero-row"><div><b>${clock(pr.ifFitnessNow)}</b><small>${t("following the plan, with today's fitness")}</small></div>
      ${pr.ifBestFitness ? `<div><b>${clock(pr.ifBestFitness.s)}</b><small>${t("if you get back to your level of {d}", { d: esc(pr.ifBestFitness.from.date.slice(0, 7)) })}</small></div>` : ""}</div>
    ${pr.goalHalfS ? `<p>${t("Goal {g}: you need to be able to run a {h} half marathon by then.", { g: `<b>${esc(s.goal?.time ?? "")}</b>`, h: `<b>${clock(pr.goalHalfS)}</b>` })}</p>` : ""}
    <details class="lab-fold"><summary>${t("Finish time by training volume")}</summary><ul class="lab-kat">${pr.kAt.map((x) => `<li><span>${x.km} km/${t("wk")}</span><b>${clock(x.s)}</b></li>`).join("")}</ul></details></div>`;
}

/** Garmin's VO2max next to the app's VDOT: different scales, so the 8-week trends are what is compared. */
function vo2Line(s, tr) {
  const g = s.readiness?.garminVo2, v = s.fitness?.vdot;
  if (!g || !v) return "";
  const dv = tr.length > 8 ? Math.round((tr.at(-1).vdot - tr.at(-9).vdot) * 10) / 10 : null, dg = g.change8w;
  const sg = (x) => (x > 0 ? `+${x}` : `${x}`), dir = (x) => (x == null ? 0 : x >= 0.5 ? 1 : x <= -0.5 ? -1 : 0);
  const verdict = dv == null || dg == null ? "" : dir(dv) === dir(dg) ? (dir(dv) > 0 ? t("Both going up: you are getting fitter.") : dir(dv) < 0 ? t("Both going down: check rest and volume.") : t("Both steady.")) : t("They disagree: Garmin looks at every run's heart rate, VDOT at your pace and races. Give it a few weeks.");
  return `<p class="hint lab-vo2">${t("Garmin VO2max")} <b>${esc(g.value)}</b>${dg != null ? ` (${sg(dg)} ${t("in 8 wk")})` : ""} · VDOT <b>${esc(v)}</b>${dv != null ? ` (${sg(dv)} ${t("in 8 wk")})` : ""}. ${t("Garmin's number reads higher; compare how they move.")} ${verdict}</p>`;
}
function predictor(s) {
  const f = s.fitness;
  if (!f?.races) return "";
  const mar = s.prediction?.estimates?.find((e) => e.model === "vdot-now-personal")?.s;
  const bt = f.backtest, mae = bt?.length ? Math.round((bt.reduce((a, b) => a + Math.abs(b.errPct), 0) / bt.length) * 10) / 10 : null;
  const tr = f.trend ?? [], lo = Math.min(...tr.map((x) => x.vdot)) - 1, hi = Math.max(...tr.map((x) => x.vdot));
  const cells = [["5K", f.races["5k"]], ["10K", f.races["10k"]], [t("Half"), f.races.half], [t("Marathon"), f.races.marathon]];
  if (mar) cells.push([t("Marathon (your fade)"), mar]);
  return `<div class="lab-card"><span class="label">${t("If you raced today")}</span>
    <div class="lab-paces">${cells.map(([k, v]) => `<span>${esc(k)}<b>${race(v)}</b></span>`).join("")}</div>
    ${mae !== null ? `<small>${t("Tested on your own races: average error {e} %.", { e: mae })}</small>` : ""}
    ${vo2Line(s, tr)}
  </div>
  <details class="lab-fold"><summary>${t("How it is calculated")}</summary>
  <p class="hint">VDOT <b>${esc(f.vdot)}</b>${f.se ? ` ± ${esc(f.se)}` : ""} · ${f.source === "hr" ? t("From the heart rate and pace of {n} runs in the last 6 weeks, calibrated with {r} of your races.", { n: f.runsUsed, r: f.calibration.length }) : ""}
    ${f.hr?.source === "garmin" && f.hr.max ? ` ${t("Max HR {m} · resting {r} (from your watch)", { m: f.hr.max, r: f.hr.rest })}` : ""}</p>
  ${tr.length > 2 ? `<div class="lab-card"><span class="label">${t("Fitness trend (26 weeks)")}</span>
    <div class="lab-bars lab-trend" role="img" aria-label="VDOT ${tr.map((x) => x.vdot).join(", ")}">${tr.map((x, i) => `<i style="height:${Math.max(3, ((x.vdot - lo) / (hi - lo || 1)) * 100)}%" title="${esc(x.date)} · VDOT ${esc(x.vdot)}">${i % 4 === 3 || i === tr.length - 1 ? `<em>${Math.round(x.vdot)}</em>` : ""}</i>`).join("")}</div></div>` : ""}
  ${f.calibration?.length ? `<details class="lab-settings"><summary>${t("Your races used to calibrate")} (${f.calibration.length})</summary><ul class="lab-runs lab-cal">${(bt ?? f.calibration).slice().reverse().map((c) => `<li><span>${esc(c.date)}</span><b>${esc(c.km)} km</b><span>${esc(c.actual ?? c.time)}</span><span>${c.predicted ? `${t("predicted")} ${esc(c.predicted)} (${c.errPct > 0 ? "+" : ""}${esc(c.errPct)} %)` : ""}</span></li>`).join("")}</ul></details>` : ""}</details>`;
}

const KIND = { steady: "steady", tempo: "tempo", intervals: "intervals", "cruise-intervals": "cruise intervals", "short-intervals": "short intervals", fartlek: "fartlek", strides: "strides" };
function runRow(x) {
  const tags = [x.kind && x.kind !== "steady" ? `<i class="lab-tag">${t(KIND[x.kind] ?? x.kind)}</i>` : "",
    x.rpe != null ? `<i class="lab-tag" title="RPE">${t("effort")} ${esc(x.rpe)}</i>` : "",
    x.feel ? `<i class="lab-tag is-${esc(x.feel.replace(" ", "-"))}">${t(x.feel)}</i>` : "",
    x.weather?.tempC != null ? `<i class="lab-tag">${esc(Math.round(x.weather.tempC))} °C</i>` : "",
    x.decoupling != null ? `<i class="lab-tag" title="${t("aerobic decoupling")}">Pa:HR ${esc(x.decoupling)} %</i>` : ""].join("");
  return `<li><span>${esc(x.date)}</span><b>${esc(x.km)} km</b><span>${pace(x.paceS)}/km</span><span>${x.avgHr ? `${esc(x.avgHr)} bpm` : ""}</span>
    ${x.repSummary || tags ? `<div class="lab-more">${x.repSummary ? `<b>${esc(x.repSummary)}</b>` : ""}${tags}</div>` : ""}</li>`;
}
function workoutsCard(s) {
  if (!s.workouts?.length) return "";
  return `<div class="lab-card"><ul class="lab-wos">${s.workouts.map((x) => `<li><details><summary><span>${esc(x.date)}</span> <i class="lab-tag">${t(KIND[x.kind] ?? x.kind)}</i> <b>${esc(x.repSummary)}</b>${x.rpe != null ? ` <i class="lab-tag">${t("effort")} ${esc(x.rpe)}</i>` : ""}${x.feel ? ` <i class="lab-tag">${t(x.feel)}</i>` : ""}</summary>
    <div class="lab-tablewrap"><table class="lab-table"><thead><tr><th>#</th><th>m</th><th>${t("time")}</th><th>${t("pace")}</th><th>HR</th><th>${t("rec")}</th></tr></thead><tbody>
    ${x.workout.reps.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.distM)}</td><td>${pace(r.timeS)}</td><td>${pace(r.paceS)}</td><td>${esc(r.avgHr ?? "")}${r.maxHr ? `/${esc(r.maxHr)}` : ""}</td><td>${x.workout.rests[i] ? pace(x.workout.rests[i].timeS) : ""}</td></tr>`).join("")}</tbody></table></div></details></li>`).join("")}</ul>
    <small>${t("Structured workouts come from the laps your watch marks as work and rest; the rest are found in the speed trace (fartlek, tempo).")}</small></div>`;
}

function pacesCard(s, pl) {
  const f = s.fitness, pc = f?.paces;
  const why = pc ? `<details class="lab-what"><summary>${t("Where these paces come from")}</summary><p>${t("From your fitness today, not from your goal: VDOT {v} is worked out from the pace and heart rate of your recent runs, calibrated with your own races. Training at goal pace before you have it is how runners get hurt. After every Garmin sync it is worked out again: if you get faster, the paces move by themselves.", { v: esc(f.vdot) })}</p>${pl?.goalPaceS ? `<p>${t("Your goal marathon pace: {p} /km (shown next to marathon-pace work, so you see the gap).", { p: pace(pl.goalPaceS) })}</p>` : ""}</details>` : "";
  return `<div class="lab-card"><span class="label">${t("Your paces")} · VDOT ${esc(f?.vdot ?? "–")}</span>${pc ? `<div class="lab-paces">
      <span>${t("Easy")}<b>${pace(pc.easy[0])}–${pace(pc.easy[1])}</b></span><span>${t("Marathon")}<b>${pace(pc.marathon)}</b></span>
      <span>${t("Threshold")}<b>${pace(pc.threshold)}</b></span><span>${t("Interval")}<b>${pace(pc.interval)}</b></span><span>${t("Repetition")}<b>${pace(pc.repetition)}</b></span></div>${why}` : `<p class="hint">${t("Add a recent race time to get your paces.")}</p>`}</div>`;
}

/** Progress: the prediction first, then how it was built (each in a fold). */
/** His effort answers (watch, 1–10) next to what heart rate and training effect say, last 4 weeks. */
function effortCard(s) {
  const m = s.effortCheck?.month;
  if (!m) return "";
  const verdict = m.verdict === "low" ? t("You rate runs easier than they were. In intervals, threshold or long runs put 7–8 even when they went well.")
    : m.verdict === "high" ? t("You rate runs harder than the watch measured. If it was easy, put 2–3 even if it cost you: that goes in “how did you feel”.") : t("Well calibrated.");
  const row = (r) => `<li class="lab-eff"><span>${esc(new Date(`${r.date}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" }))} · ${esc(r.km)} km${r.feel ? ` · ${esc(t(r.feel.replace("_", " ")))}` : ""}</span>
    <span class="lab-eff-bar" role="img" aria-label="${t("you")} ${esc(r.rpe)}, ${t("watch")} ${esc(r.expected)}"><i class="me" style="width:${r.rpe * 10}%"></i><i class="w" style="width:${r.expected * 10}%"></i></span>
    <b class="${Math.abs(r.gap) <= 1.5 ? "ok" : "off"}">${esc(r.rpe)} · ${esc(r.expected)}</b></li>`;
  return `<div class="lab-card"><span class="label">${t("Your effort vs the watch")} · ${t("last 4 weeks")}</span>
    <p>${t("You rated {r}/10 on average; heart rate and training effect say {e}. {c} of {n} runs match (±1.5).", { r: m.rpe, e: m.expected, c: m.close, n: m.n })}</p>
    <p class="hint">${verdict}</p>
    <ul class="lab-effs"><li class="lab-eff lab-eff-h"><span></span><span><i class="me"></i> ${t("you")} <i class="w"></i> ${t("watch")}</span><b></b></li>${m.runs.slice(0, 8).map(row).join("")}</ul>
    <details class="lab-fold"><summary>${t("How to answer on the watch")}</summary>
      <p class="hint">${t("Effort (1–10): how hard the session was, in absolute terms. 1–2 very easy, 3–4 easy, 5–6 moderate, 7–8 hard (threshold, intervals, long run), 9–10 all-out.")}</p>
      <p class="hint">${t("How you felt: how your body responded compared with what you expected for that session. A hard session can feel strong; an easy run that feels weak is an early sign of fatigue.")}</p></details>
  </div>`;
}
function progressView(s) {
  const maxKm = Math.max(1, ...s.volume.weeklyKm);
  const fold = (title, body) => (body ? `<details class="lab-fold"><summary>${title}</summary>${body}</details>` : "");
  const load = s.load ? `<div class="lab-card"><span class="label">${t("Fitness")} · ${t("Fatigue")} · ${t("Form")}</span><b>${s.load.ctl} · ${s.load.atl} · ${s.load.tsb > 0 ? "+" : ""}${s.load.tsb}</b>
      <small>${t(s.load.basis === "trimp" ? "load from heart rate (TRIMP)" : "load from minutes (add max and resting HR for TRIMP)")}</small>
      ${s.crossTraining?.month?.length ? `<small>${t("Also counted, last 4 weeks")}: ${s.crossTraining.month.map((k) => `${esc(t(SPORT[k.kind] ?? k.kind))} ${k.n} × · ${esc(k.min)} min`).join(" · ")}</small>` : ""}</div>` : "";
  const volume = `<div class="lab-card"><span class="label">${t("Last 8 weeks")}</span>
    <div class="lab-bars" role="img" aria-label="${s.volume.weeklyKm.join(", ")} km">${s.volume.weeklyKm.map((k) => `<i style="height:${Math.max(3, (k / maxKm) * 100)}%" title="${k} km"><em>${Math.round(k)}</em></i>`).join("")}</div>
    <small><b>${esc(s.volume.meanWeeklyKm)}</b> ${t("km/week on average")} · ${t("Next long run: at most {k} km", { k: s.guards.nextLongRunMaxKm })}</small></div>`;
  const runs = `<div class="lab-card"><ul class="lab-runs lab-runs2">${s.recent.map(runRow).join("")}</ul>
    ${s.feel?.runs ? `<small>${t("Last 14 days: effort {r}/10 on average · {w} runs felt weak · from the questions your Forerunner asks after each run.", { r: s.feel.rpeMean ?? "–", w: s.feel.weak })}</small>` : ""}</div>`;
  return `${raceDayCard(s)}${predictor(s)}${effortCard(s)}
    ${fold(t("Your marathons and how you prepared them"), marathonCard(s))}
    ${fold(t("Quality sessions"), workoutsCard(s))}
    ${fold(t("Recent runs"), runs)}
    ${fold(t("Training load and volume"), `<div class="lab-grid">${load}</div>${volume}`)}`;
}
