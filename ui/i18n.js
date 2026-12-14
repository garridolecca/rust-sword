// Interface language (English / Spanish).
//
// The interface is written in English; in Spanish a MutationObserver swaps
// every interface text node and the title / placeholder / aria attributes
// using the dictionary below (exact phrases first, then patterns).
// Content — Bible text, commentaries, dictionaries, lexicon entries, notes —
// is never touched: those containers carry data-noi18n (or are listed in
// CONTENT below).

const CONTENT = "#bible-text, .il, .ask-card p, .conf-doc, .family-text, .family-hymn p, .mem-text, .shared-body, .ws-forms, .gram-w, .live-code b, .reader-body, #reader-title, #reader-author, .comm-sec > p, .outline-body > p, .dict-entry, .lex-row div, .lemma, .lex-xlit, .cmp-item div, .hit div, .list-item p, .xref span, textarea, .tooltip .tt-text, .vs-text, .vs-comm p, .vs-word .lemma, .vs-word .en, .vs-word .def, .vs-note, .topic-body, .topic-title, .illus blockquote, .illus-point, .note-prev, #pr-text, .sermon-item small, [data-noi18n]";

const ES = {
  // top bar & navigation
  "Rust-Sword": "Rust-Sword",
  "Back (Alt+Left)": "Atrás (Alt+Izquierda)", "Forward (Alt+Right)": "Adelante (Alt+Derecha)",
  "Go to a passage (jn 3:16) or search the Bible…": "Ir a un pasaje (Juan 3:16) o buscar en la Biblia…",
  "Passage (jn 3:16) or search…": "Pasaje (Juan 3:16) o buscar…",
  "Get the app": "Descargar la app", "Install Rust-Sword on Windows or Mac": "Instala Rust-Sword en Windows, Mac o Android",
  "Show or hide panels": "Mostrar u ocultar paneles", "Show/hide the Bible": "Mostrar/ocultar la Biblia",
  "Show/hide commentary & study tools": "Mostrar/ocultar comentarios y herramientas",
  "Bible": "Biblia", "Study": "Estudio", "Smaller text": "Texto más pequeño", "Larger text": "Texto más grande",
  "Text size (everything)": "Tamaño del texto (todo)", "Theme": "Tema", "Settings": "Ajustes",
  "Google Drive sync": "Sincronizar con Google Drive",
  // rail & drawers
  "Search": "Buscar", "Search (Ctrl+Shift+F)": "Buscar (Ctrl+Mayús+F)", "Library": "Biblioteca", "Marks": "Marcadores",
  "Bookmarks": "Marcadores", "Notes": "Notas", "Notes & highlights": "Notas y resaltados", "Plan": "Plan",
  "Reading plan": "Plan de lectura", "About": "Acerca de", "About Rust-Sword": "Acerca de Rust-Sword", "Close": "Cerrar",
  // bible panel
  "Choose book and chapter": "Elegir libro y capítulo", "Previous chapter": "Capítulo anterior", "Next chapter": "Capítulo siguiente",
  "← Previous chapter": "← Capítulo anterior", "Next chapter →": "Capítulo siguiente →",
  "Parallel": "Paralela", "Add a parallel Bible": "Añadir una Biblia paralela", "Strong's numbers": "Números Strong",
  "Hover": "Al pasar", "Old Testament": "Antiguo Testamento", "New Testament": "Nuevo Testamento",
  "Drag to resize": "Arrastra para cambiar el tamaño",
  // study tabs
  "Commentary": "Comentario", "Works": "Obras", "Cross-refs": "Referencias", "Lexicon": "Léxico",
  "Dictionary": "Diccionario", "Compare": "Comparar",
  "Sermons & treatises by Puritans and Reformers, indexed by passage": "Sermones y tratados de puritanos y reformadores, indexados por pasaje",
  "Verse": "Versículo", "Chapter": "Capítulo", "Book": "Libro", "All": "Todos",
  "Commentary text size": "Tamaño del texto del comentario",
  "Verse: only comments on the selected verse · Chapter: the whole chapter · Book: outline of the whole book":
    "Versículo: solo comentarios sobre el versículo · Capítulo: todo el capítulo · Libro: índice de todo el libro",
  "Commentaries": "Comentarios", "Works & sermons": "Obras y sermones", "Dictionaries": "Diccionarios",
  "public domain": "dominio público", "Loading…": "Cargando…",
  "Cross references": "Referencias cruzadas",
  "Cross references: OpenBible.info (CC-BY), ranked by votes.": "Referencias cruzadas: OpenBible.info (CC-BY), ordenadas por votos.",
  "Definition": "Definición", "Derivation": "Derivación", "KJV usage": "Uso en la KJV", "Translated in the KJV as": "Traducido en la KJV como",
  "Strong's number or English word (love, G26, H7225)…": "Número Strong o palabra en inglés (love, G26, H7225)…",
  "Look up a topic, person or place…": "Buscar un tema, persona o lugar…", "Search for a term above.": "Busca un término arriba.",
  "Compare translations": "Comparar traducciones", "Other notes in this chapter": "Otras notas en este capítulo",
  // verse menu
  "Add note": "Añadir nota", "Edit note": "Editar nota", "Bookmark": "Marcador", "Remove bookmark": "Quitar marcador",
  "Copy verse": "Copiar versículo", "Copy with citation": "Copiar con cita", "Copy": "Copiar",
  "Commentary on this verse": "Comentario sobre este versículo", "Works & sermons on this verse": "Obras y sermones sobre este versículo",
  "Read aloud": "Leer en voz alta", "Stop reading": "Detener lectura", "Remove highlight": "Quitar resaltado",
  // search
  "Words, \"a phrase\", believ*, or G2316": "Palabras, \"una frase\", cre*, o G2316",
  "All words": "Todas las palabras", "Any word": "Cualquier palabra", "Exact phrase": "Frase exacta", "Strong's #": "Nº Strong",
  "Whole Bible": "Toda la Biblia", "Searching…": "Buscando…", "Distribution by book (OT · NT)": "Distribución por libro (AT · NT)",
  // library
  "Get commentaries": "Obtener comentarios", "On this device": "En este dispositivo", "Bibles": "Biblias",
  "Lexicon & tools": "Léxico y herramientas", "Strong's Hebrew & Greek Dictionaries": "Diccionarios hebreo y griego de Strong",
  "Install": "Instalar", "Remove": "Quitar", "Update": "Actualizar", "Open": "Abrir", "Add as parallel": "Añadir como paralela",
  "✓ Installed": "✓ Instalado", "Already installed": "Ya instalado", "All eras": "Todas las épocas",
  "Loading catalogue…": "Cargando catálogo…", "Nothing matches.": "No hay resultados.", "None installed yet.": "Nada instalado todavía.",
  "Retry": "Reintentar", "Show it": "Mostrarlo", "Open it": "Abrirlo",
  "Verse-by-verse commentaries. They appear as tabs under Commentary.": "Comentarios versículo por versículo. Aparecen como pestañas en Comentario.",
  "Puritan and Reformer works and Spurgeon's sermons, indexed by the passages they expound or cite. They appear as tabs under Works.":
    "Obras de puritanos y reformadores y sermones de Spurgeon, indexados por los pasajes que exponen o citan. Aparecen como pestañas en Obras.",
  "Bible dictionaries and encyclopedias. They appear under Dictionary.": "Diccionarios y enciclopedias bíblicas. Aparecen en Diccionario.",
  "Reformers": "Reformadores", "Puritans": "Puritanos", "18th century": "Siglo XVIII", "19th century": "Siglo XIX",
  "20th century": "Siglo XX", "Church Fathers & Medieval": "Padres de la Iglesia y medievales", "Other": "Otros",
  // bookmarks / notes / plan
  "No bookmarks yet. Click a verse number to bookmark it.": "Aún no hay marcadores. Haz clic en el número de un versículo para marcarlo.",
  "No notes yet.": "Aún no hay notas.", "No highlights yet.": "Aún no hay resaltados.", "Delete note": "Borrar nota",
  "Start today": "Empezar hoy", "Read the whole Bible in 365 days, about 3–4 chapters a day.": "Lee toda la Biblia en 365 días, unos 3–4 capítulos al día.",
  // settings
  "Light": "Claro", "Sepia": "Sepia", "Dark": "Oscuro", "Language": "Idioma", "Interface language": "Idioma de la interfaz",
  "Text size": "Tamaño del texto", "Everything: Bible, commentaries, dictionary, lexicon, notes, search": "Todo: Biblia, comentarios, diccionario, léxico, notas, búsqueda",
  "Study panel size": "Tamaño del panel de estudio", "Extra scaling for commentaries & tools": "Escala adicional para comentarios y herramientas",
  "Panels": "Paneles", "Commentary & study": "Comentario y estudio", "Commentary shows": "El comentario muestra",
  "Whole chapter": "Todo el capítulo", "Selected verse only": "Solo el versículo seleccionado",
  "Bible font": "Fuente de la Biblia", "Serif": "Con serifa", "Sans-serif": "Sin serifa", "Layout": "Diseño",
  "For a single Bible": "Para una sola Biblia", "Paragraphs": "Párrafos", "Verse per line": "Un versículo por línea",
  "Words of Christ in red": "Palabras de Cristo en rojo", "On": "Sí", "Off": "No", "KJV only": "Solo KJV y RV1909",
  "Hidden": "Ocultos", "On hover": "Al pasar el cursor", "Always shown": "Siempre visibles",
  "Your data": "Tus datos", "Notes, highlights, bookmarks": "Notas, resaltados, marcadores", "Export": "Exportar", "Import": "Importar",
  "Citation style": "Estilo de cita", "Simple": "Sencillo", "Turabian footnote": "Nota al pie (Turabian)",
  "Keep notes, highlights, bookmarks, reading plan, settings and installed modules safe and the same on all your devices. Uses a private app folder in your Drive.":
    "Mantén tus notas, resaltados, marcadores, plan de lectura, ajustes y módulos instalados seguros e iguales en todos tus dispositivos. Usa una carpeta privada de la app en tu Drive.",
  "Connect Google Drive": "Conectar Google Drive", "Waiting for Google…": "Esperando a Google…", "Sync now": "Sincronizar ahora",
  "Syncing…": "Sincronizando…", "Disconnect": "Desconectar", "Not configured in this build yet.": "Todavía no configurado en esta versión.",
  "Not available in this build. Use Export / Import.": "No disponible en esta versión. Usa Exportar / Importar.",
  "Saved in your app-data folder.": "Guardado en la carpeta de datos de la app.",
  "Saved on this phone. Export it to keep a backup or move it to another device.": "Guardado en este teléfono. Exporta para tener una copia o pasarlo a otro dispositivo.",
  "Saved in this browser (local storage). Export it to keep a backup or move it to the desktop app.": "Guardado en este navegador. Exporta para tener una copia o pasarlo a la app de escritorio.",
  "What's new": "Novedades", "What's new / all versions": "Novedades / todas las versiones", "Download page": "Página de descarga",
  "Keyboard": "Teclado", "Texts & data": "Textos y datos",
  // updates & sync messages
  "Download update": "Descargar actualización", "Later": "Más tarde",
  "Updated from your other devices.": "Actualizado desde tus otros dispositivos.", "Removed.": "Quitado.",
  "Bookmark removed": "Marcador quitado", "Clipboard unavailable": "Portapapeles no disponible",
  "Sign in with Google in your browser, then come back here.": "Inicia sesión con Google en tu navegador y vuelve aquí.",
  "Disconnected from Google Drive. Your data stays on this device.": "Desconectado de Google Drive. Tus datos se quedan en este dispositivo.",
  "Click to sync with Google Drive": "Haz clic para sincronizar con Google Drive",
  "Imported notes, highlights and bookmarks": "Notas, resaltados y marcadores importados",
  "No comment on": "Sin comentario sobre", "Not found.": "No encontrado.",
  "Read the original ↗": "Leer el original ↗", "Free scan of the original book (Internet Archive)": "Copia escaneada gratuita del libro original (Internet Archive)",
  "Double-click a word to open it in the Lexicon": "Doble clic en una palabra para abrirla en el Léxico",
  "Open the full book": "Abrir el libro completo", "Read the whole book here, opened at this page": "Lee el libro completo aquí, abierto en esta página",
  "scan ↗": "escaneo ↗", "Close the book": "Cerrar el libro", "Previous page": "Página anterior", "Next page": "Página siguiente",
  "Book reader": "Lector de libros",
  "Through the ages": "A través de los siglos", "How the church has read this verse": "Cómo ha leído la iglesia este versículo",
  "How the church has read this verse, era by era": "Cómo ha leído la iglesia este versículo, época por época",
  "Gathering every commentary and work on this verse…": "Reuniendo todos los comentarios y obras sobre este versículo…",
  "Read more": "Leer más", "Show less": "Mostrar menos", "Add more": "Añadir más",
  "Today": "Hoy", "Today: daily reading and Bible plan": "Hoy: lectura diaria y plan bíblico", "Morning": "Mañana", "Evening": "Noche",
  "Previous reading": "Lectura anterior", "Next reading": "Lectura siguiente", "Reading plan": "Plan de lectura",
  "Read aloud is not available on this device.": "La lectura en voz alta no está disponible en este dispositivo.",
  "Hymns": "Himnos", "Remove all": "Quitar todos", "Map": "Mapa", "Creation": "Creación", "Patriarchs": "Patriarcas", "Exodus": "Éxodo", "Judges": "Jueces", "Kingdom": "Reino", "Divided kingdom": "Reino dividido", "Exile": "Exilio", "Return": "Regreso", "Between the Testaments": "Entre los Testamentos", "Christ": "Cristo", "Church": "Iglesia", "Import from e-Sword (.cmti, .cmtx, .notx)": "Importar desde e-Sword (.cmti, .cmtx, .notx)",
  "Interlinear": "Interlineal", "Interlinear (Hebrew / Greek)": "Interlineal (hebreo / griego)", "Interlinear on / off": "Interlineal sí / no", "Interlinear: Hebrew / Greek under each verse (on / off)": "Interlineal: hebreo / griego bajo cada versículo (sí / no)", "Interlinear off": "Interlineal desactivado", "Interlinear on: Hebrew / Greek under each verse (press I to turn off)": "Interlineal activado: hebreo / griego bajo cada versículo (pulsa I para quitarlo)", "The interlinear needs an internet connection the first time.": "El interlineal necesita internet la primera vez.", "Ask the library (question)": "Preguntar a la biblioteca", "Ask the library a question": "Hacer una pregunta a la biblioteca", "Key verses": "Versículos clave", "Finding the passages on your question…": "Buscando los pasajes sobre tu pregunta…", "Live": "En vivo", "Live: share with the congregation": "En vivo: compartir con la congregación", "Live: share the verse with the congregation": "En vivo: compartir el versículo con la congregación", "Preaching or teaching?": "¿Predicas o enseñas?", "Share your place in the Bible: the congregation scans a code and their phones follow every verse you open.": "Comparte dónde estás en la Biblia: la congregación escanea un código y su teléfono sigue cada versículo que abres.", "Start sharing live": "Compartir en vivo", "Follow a preacher": "Seguir a un predicador", "Room code": "Código de sala", "Join": "Unirse", "Or scan the preacher's QR code with your camera.": "O escanea con la cámara el código QR del predicador.", "You are sharing live.": "Estás compartiendo en vivo.", "Copy link": "Copiar enlace", "Show the code full screen": "Mostrar el código en pantalla completa", "Stop sharing": "Dejar de compartir", "Stop following": "Dejar de seguir", "Following the preacher live": "Siguiendo al predicador en vivo", "Scan to follow along": "Escanea para seguir la lectura", "Link copied": "Enlace copiado", "⏰ Daily reminder": "⏰ Recordatorio diario", "Time": "Hora", "Google Calendar": "Google Calendar", "Apple / Outlook (.ics)": "Apple / Outlook (.ics)", "Notify me in this app": "Avisarme en esta app", "✓ Notify me in this app": "✓ Avisarme en esta app", "The calendar reminder works on every phone, even when Rust-Sword is closed. It links back to today's reading.": "El recordatorio del calendario funciona en cualquier teléfono, aunque Rust-Sword esté cerrado. Abre la lectura de hoy.", "In-app reminder off": "Recordatorio en la app desactivado", "Open the downloaded file to add the daily reminder to your calendar": "Abre el archivo descargado para agregar el recordatorio diario a tu calendario",
  "Guide": "Guía", "Passage guide: key words, outline, parallels and who treats the chapter at length": "Guía del pasaje: palabras clave, bosquejo, paralelos y quién lo comenta a fondo", "Key words": "Palabras clave", "frequent here, rare elsewhere": "frecuentes aquí, raras en otras partes", "Outline": "Bosquejo", "Who treats it at length": "Quién lo comenta a fondo", "Parallel passages": "Pasajes paralelos", "chapters its cross references point to most": "capítulos a los que más apuntan sus referencias", "In the creeds & confessions": "En los credos y confesiones", "Gathering the guide to this chapter…": "Preparando la guía de este capítulo…", "Word study": "Estudio de la palabra", "Where it is used": "Dónde se usa", "English (KJV)": "Inglés (KJV)", "Hebrew / Greek grammar": "Gramática hebrea / griega", "Greek aorist imperatives": "Imperativos aoristos (griego)", "Greek present participles": "Participios presentes (griego)", "Greek passive verbs": "Verbos pasivos (griego)", "Greek perfect indicatives": "Indicativos perfectos (griego)", "Hebrew Piel verbs": "Verbos Piel (hebreo)", "Hebrew Hiphil verbs": "Verbos Hifil (hebreo)", "Hebrew Qal imperatives": "Imperativos Qal (hebreo)", "Hebrew Niphal perfects": "Perfectos Nifal (hebreo)", "Creeds & confessions": "Credos y confesiones", "Creeds, confessions & catechisms": "Credos, confesiones y catecismos", "← All documents": "← Todos los documentos", "Ancient creeds": "Credos antiguos", "Confessions": "Confesiones", "Confessions & articles": "Confesiones y artículos", "Catechisms": "Catecismos", "Catechisms explained": "Catecismos explicados", "Scripture memory": "Memorizar la Escritura", "Scripture memory (flashcards)": "Memorizar la Escritura (tarjetas)", "Review now": "Repasar ahora", "Show the verse": "Mostrar el versículo", "Again": "Otra vez", "Hard": "Difícil", "Good": "Bien", "Easy": "Fácil", "Say it aloud from the first letters, then check.": "Dilo en voz alta a partir de las primeras letras y luego comprueba.", "Nothing due today. Add verses to start memorising.": "Nada pendiente hoy. Agrega versículos para empezar a memorizar.", "Review done. Well done!": "Repaso terminado. ¡Muy bien!", "Family devotions": "Devocional familiar", "‹ Yesterday": "‹ Ayer", "Tomorrow ›": "Mañana ›", "Talk about it": "Conversen", "Pray": "Oren", "Sing": "Canten", "Thank God for one thing in this passage, and ask Him to help each of you live it out today.": "Den gracias a Dios por algo de este pasaje y pídanle que ayude a cada uno a vivirlo hoy.", "🔊 Read it aloud": "🔊 Leer en voz alta", "⛶ Full screen": "⛶ Pantalla completa", "Who is God in this passage, and what is He like?": "¿Quién es Dios en este pasaje y cómo es?", "What did the people in it do, and why?": "¿Qué hicieron las personas y por qué?", "What does this teach our family to do or believe this week?": "¿Qué nos enseña como familia a hacer o creer esta semana?", "What surprised you in this reading?": "¿Qué te sorprendió de esta lectura?", "How do we see Jesus, or our need of Him, here?": "¿Cómo vemos aquí a Jesús, o nuestra necesidad de Él?", "Is there a promise to trust or a command to obey?": "¿Hay una promesa que creer o un mandato que obedecer?", "What would you have felt if you were there?": "¿Qué habrías sentido si hubieras estado allí?", "What does this show us about sin and about grace?": "¿Qué nos muestra sobre el pecado y la gracia?", "What can we thank God for because of this passage?": "¿Por qué podemos dar gracias a Dios por este pasaje?", "Slides (PowerPoint)": "Diapositivas (PowerPoint)", "Share link": "Compartir enlace", "Shared with you": "Compartido contigo", "Save a copy": "Guardar una copia", "Listen: narrated audio Bible (this chapter)": "Escuchar: Biblia en audio narrada (este capítulo)", "Next chapter": "Capítulo siguiente", "Listen to the chapter (narrated audio Bible)": "Escuchar el capítulo (Biblia en audio)", "⬇ Download everything for offline use": "⬇ Descargar todo para usar sin internet", "Opening the dictionary…": "Abriendo el diccionario…", "Dictionary": "Diccionario",
  "This verse": "Este versículo", "Topics": "Temas", "Illustrations": "Ilustraciones", "Sermon": "Sermón", "Prayer": "Oración", "Sermon builder": "Preparar sermón", "Prayer list": "Lista de oración", "Text": "Texto", "Original words": "Palabras originales", "Commentaries & works": "Comentarios y obras", "Hymns on this verse": "Himnos sobre este versículo", "Your study": "Tu estudio", "Write a note": "Escribir una nota", "Read in full →": "Leer completo →", "Compare side by side": "Comparar lado a lado", "Side by side": "Lado a lado", "Open hymns →": "Abrir himnos →", "＋ Point": "＋ Punto", "＋ This verse": "＋ Este versículo", "＋ Note": "＋ Nota", "Export to Word": "Exportar a Word", "Copy text": "Copiar texto", "Delete": "Eliminar", "Add": "Agregar", "Praying": "Orando", "Answered": "Respondidas", "Prayer request…": "Petición de oración…", "Keep offline": "Guardar sin conexión", "✓ Offline": "✓ Sin conexión", "Keep every installed module offline": "Guardar todos los módulos sin conexión", "By meaning": "Por significado", "In commentaries & works": "En comentarios y obras", "Stop": "Detener", "Keep reading": "Seguir leyendo", "High contrast": "Alto contraste", "Easy to read (dyslexia-friendly)": "Fácil de leer (apto para dislexia)", "Whole Bible in a year": "Toda la Biblia en un año", "Whole Bible in two years": "Toda la Biblia en dos años", "New Testament in 90 days": "Nuevo Testamento en 90 días", "The Gospels in 30 days": "Los Evangelios en 30 días", "Psalms & Proverbs monthly": "Salmos y Proverbios cada mes", "Switch": "Cambiar", "Keyboard shortcuts": "Atajos de teclado", "Search by meaning": "Buscar por significado", "Search commentaries & works": "Buscar en comentarios y obras", "Read this chapter aloud": "Leer este capítulo en voz alta", "Present this verse full screen": "Presentar este versículo en pantalla completa", "Share this verse as an image": "Compartir este versículo como imagen", "Add this verse to my sermon": "Agregar este versículo a mi sermón", "Open sermon builder": "Abrir preparación de sermón", "Today & reading plans": "Hoy y planes de lectura", "Note on this verse": "Nota en este versículo", "Image saved.": "Imagen guardada.", "＋ Sermon": "＋ Sermón", "＋ Add to sermon": "＋ Agregar al sermón", "Update now": "Actualizar ahora", "Updates": "Actualizaciones", "Install automatically": "Instalar automáticamente",
  "Check for updates": "Buscar actualizaciones", "Checking for updates…": "Buscando actualizaciones…", "Installing…": "Instalando…",
  "Downloading in the background": "Descargando en segundo plano", "Downloading": "Descargando",
  "Downloading the update… When it finishes, tap it and choose Install.": "Descargando la actualización… Cuando termine, tócala y elige Instalar.", "Show all tabs": "Mostrar todas las pestañas", "Fewer tabs": "Menos pestañas",
  "No commentary on this verse": "Ningún comentario sobre este versículo", "chapter only": "solo el capítulo",
  "nothing on this chapter": "nada sobre este capítulo", "Commentaries with nothing on this verse": "Comentarios sin nada sobre este versículo",
  "Everything in this section is already installed.": "Todo en esta sección ya está instalado.", "Desktop": "Escritorio", "Android": "Android", "Web": "Web", "Web · WebAssembly": "Web · WebAssembly",
};

// phrases with variable parts
const ES_PATTERNS = [
  [/^Copied (.+)$/, "Copiado: $1"],
  [/^Map & timeline · (.+)$/, "Mapa y cronología · $1"], [/^Around (\d+) BC$/, "Hacia el $1 a. C."], [/^Around AD (\d+)$/, "Hacia el $1 d. C."],
  [/^Study · (.+)$/, "Estudio · $1"], [/^Added to “(.+)”\.$/, "Agregado a “$1”."], [/^(\d+) speak to this verse$/, "$1 hablan de este versículo"],
  [/^Topics that cite (.+)$/, "Temas que citan $1"], [/^Verses closest in meaning to “(.+)”$/, "Versículos más cercanos en significado a “$1”"],
  [/^Go to (.+)$/, "Ir a $1"], [/^Search the Bible for “(.+)”$/, "Buscar en la Biblia “$1”"], [/^Search by meaning: “(.+)”$/, "Buscar por significado: “$1”"],
  [/^Link to (.+)$/, "Vincular a $1"], [/^Illustrations · (.+)$/, "Ilustraciones · $1"],
  [/^Restored from (Google Drive|the backup): (.+)\.$/, (m, w, list) => `Restaurado desde ${w === "Google Drive" ? "Google Drive" : "la copia"}: ${list.replace(/\bnotes?\b/g, "notas").replace(/\bhighlights?\b/g, "resaltados").replace(/\bbookmarks?\b/g, "marcadores").replace(/\bmodules?\b/g, "módulos").replace("your settings", "tu configuración").replace(/, /g, ", ")}.`],
  [/^Replace your current notes and settings on all devices with the backup from (.+)\?$/, "¿Reemplazar tus notas y configuración en todos tus dispositivos con la copia del $1?"], [/^Remove (.+)\?$/, "¿Quitar $1?"], [/^Removed (\d+) modules\.$/, "$1 módulos quitados."],
  [/^Remove all (\d+) installed (commentaries|works)\?$/, (m, n, k) => `¿Quitar los ${n} ${k === "works" ? "obras" : "comentarios"} instalados?`], [/^Rust-Sword (\S+) is up to date\.$/, "Rust-Sword $1 está al día."],
  [/^Updating to Rust-Sword (\S+)…$/, "Actualizando a Rust-Sword $1…"], [/^Update failed: (.+)$/, "Error al actualizar: $1"],
  [/^Could not check for updates: (.+)$/, "No se pudo buscar actualizaciones: $1"], [/^More \((\d+)\)$/, "Más ($1)"], [/^Install all (\d+)$/, "Instalar todos ($1)"],
  [/^Confirm: install (\d+)$/, "Confirmar: instalar $1"], [/^Confirm: download (\d+) \((\d+) MB\)$/, "Confirmar: descargar $1 ($2 MB)"],
  [/^Installing (\d+)\/(\d+)…$/, "Instalando $1/$2…"], [/^nothing on (.+)$/, "nada sobre $1"],
  [/^Installed (\d+) modules\. (.*)$/, "$1 módulos instalados. Haz clic en un versículo: solo aparecen como pestañas los que lo comentan."], [/^Hymns · (.+)$/, "Himnos · $1"], [/^No hymn is written on (.+)\.$/, "Ningún himno está escrito sobre $1."],
  [/^Also on (.+)$/, "También sobre $1"], [/^Open in (.+) tab →$/, "Abrir en la pestaña $1 →"], [/^(\d+) passages$/, "$1 pasajes"],
  [/^No installed commentary or work comments on (.+)\. $/, "Ningún comentario u obra instalada comenta $1. "], [/^Could not open the book: (.+)$/, "No se pudo abrir el libro: $1"], [/^Bookmarked (.+)$/, "Marcado: $1"], [/^Switched to (.+)$/, "Cambiado a $1"],
  [/^Text size (\d+)px$/, "Tamaño del texto $1 px"], [/^Bookmark (.+)$/, "Marcar $1"], [/^Note · (.+)$/, "Nota · $1"],
  [/^Cross references · (.+)$/, "Referencias cruzadas · $1"], [/^Compare · (.+)$/, "Comparar · $1"],
  [/^Find all (\d[\d,]*) verses$/, "Ver los $1 versículos"], [/^(\d[\d,]*) verses?( with (.+))?$/, (m, n, w, s) => `${n} versículo${n === "1" ? "" : "s"}${s ? " con " + s : ""}`],
  [/^showing (\d+)$/, "mostrando $1"], [/^Day (\d+)( · today)?$/, (m, d, t) => `Día ${d}${t ? " · hoy" : ""}`],
  [/^(\d+) of 365 days$/, "$1 de 365 días"], [/^Topics in (.+)$/, "Temas en $1"],
  [/^Installed (.+?)\.?$/, "Instalado: $1"], [/^Install failed: (.+)$/, "Error al instalar: $1"],
  [/^Could not install (.+?): (.+)$/, "No se pudo instalar $1: $2"], [/^Could not connect: (.+)$/, "No se pudo conectar: $1"],
  [/^(.+) is already installed\. Find it in the Works tabs\.$/, "$1 ya está instalado. Está en las pestañas de Obras."],
  [/^(.+) is already installed\. Find it in the Commentary tabs\.$/, "$1 ya está instalado. Está en las pestañas de Comentario."],
  [/^(.+) is already being installed\. Please wait\.$/, "$1 ya se está instalando. Espera, por favor."],
  [/^Connected( as (.+))?\. Syncing…$/, (m, a, e) => `Conectado${e ? " como " + e : ""}. Sincronizando…`],
  [/^Rust-Sword (\S+) is available$/, "Rust-Sword $1 está disponible"], [/^You have (\S+)\.$/, "Tienes la $1."],
  [/^Downloading (.+)…$/, "Descargando $1…"], [/^Installing…$/, "Instalando…"], [/^Downloading (\d+)\/(\d+)…$/, "Descargando $1/$2…"],
  [/^Search (.+) \(author or title\)$/, "Buscar $1 (autor o título)"], [/^(\d+) volumes$/, "$1 volúmenes"],
  [/^(\d+) books$/, "$1 libros"], [/^whole Bible$/, "toda la Biblia"], [/^Commentaries \((\d+)\)$/, "Comentarios ($1)"],
  [/^Works & sermons \((\d+)\)$/, "Obras y sermones ($1)"], [/^Dictionaries \((\d+)\)$/, "Diccionarios ($1)"],
  [/^Notes \((\d+)\)$/, "Notas ($1)"], [/^Highlights \((\d+)\)$/, "Resaltados ($1)"], [/^Commentaries (\d+)$/, "Comentarios $1"],
  [/^Works & sermons (\d+)$/, "Obras y sermones $1"], [/^Dictionaries (\d+)$/, "Diccionarios $1"],
  [/^No comment on (.+?)\.?$/, "Sin comentario sobre $1."], [/^Highlight (\w+)$/, "Resaltar"],
  [/^Desktop · (v\S+)$/, "Escritorio · $1"], [/^Web · WebAssembly · (v\S+)$/, "Web · WebAssembly · $1"],
  [/^(.+) has no comments on (.+?)\.(.*)$/, "$1 no tiene comentarios sobre $2.$3"],
  [/^Synced with Google Drive( at (.+))?$/, (m, a, t) => `Sincronizado con Google Drive${t ? " a las " + t : ""}`],
  [/^Every (commentary|work) on the selected verse$/, (m, k) => `Todos los ${k === "work" ? "obras" : "comentarios"} sobre el versículo`],
  [/^Add (commentaries|works) from the library$/, (m, k) => `Añadir ${k === "works" ? "obras" : "comentarios"} desde la biblioteca`],
  [/^Browse (commentaries|works)$/, (m, k) => `Explorar ${k === "works" ? "obras" : "comentarios"}`],
];


// ---- My Bibles, reverse interlinear, search, plans, sermon research, offline chooser (v0.9.1)
Object.assign(ES, {
  "＋ Import a Bible": "＋ Importar una Biblia",
  "e-Sword .bbli or unprotected .bblx, MySword, MyBible, USFM, OSIS, Zefania XML or text. Kept only on this device.": "e-Sword .bbli o .bblx sin protección, MySword, MyBible, USFM, OSIS, Zefania XML o texto. Se guarda solo en este dispositivo.",
  "Kept only in this browser on this device: it is not uploaded or synced.": "Se guarda solo en este navegador, en este dispositivo: no se sube ni se sincroniza.",
  "Kept only in this app on this device: it is not uploaded or synced.": "Se guarda solo en esta aplicación, en este dispositivo: no se sube ni se sincroniza.",
  "Name": "Nombre", "Abbreviation": "Abreviatura", "Add to my Bibles": "Añadir a mis Biblias", "Cancel": "Cancelar",
  "Reverse interlinear (original under each word, KJV)": "Interlineal inverso (original bajo cada palabra, KJV)",
  "Reverse interlinear: original word under each English word (KJV)": "Interlineal inverso: palabra original bajo cada palabra (KJV)",
  "Words near each other": "Palabras cercanas entre sí", "In books & dictionaries": "En libros y diccionarios",
  "Words, \"a phrase\", believ*, -exclude, faith works /3, or G2316": "Palabras, \"una frase\", cre*, -excluir, fe obras /3, o G2316",
  "Chronological Bible in a year": "La Biblia en orden cronológico en un año",
  "Old and New Testament together (a year)": "Antiguo y Nuevo Testamento juntos (un año)",
  "Old Testament in a year": "El Antiguo Testamento en un año",
  "Psalms and wisdom books in 60 days": "Salmos y libros sapienciales en 60 días",
  "Paul's letters in 30 days": "Las cartas de Pablo en 30 días",
  "✓ On track": "✓ Al día",
  "＋ Research this verse": "＋ Investigar este versículo",
  "The verse, key words, cross references, commentators and illustrations": "El versículo, palabras clave, referencias cruzadas, comentaristas e ilustraciones",
  "Research this verse into my sermon (key words, cross references, commentators, illustrations)": "Investigar este versículo para mi sermón (palabras clave, referencias, comentaristas, ilustraciones)",
  "⬇ Download for offline use…": "⬇ Descargar para usar sin internet…",
  "In books": "En libros",
});
ES_PATTERNS.push(
  [/^([\d.,]+) verses in (\d+) books( · with Strong's numbers)?$/, (m, a, b, s) => `${a} versículos en ${b} libros${s ? " · con números Strong" : ""}`],
  [/^(.*) · yours, on this device only$/, "$1 · tuya, solo en este dispositivo"], [/^yours, on this device only$/, "tuya, solo en este dispositivo"],
  [/^(.*) · open · yours, on this device only$/, "$1 · abierta · tuya, solo en este dispositivo"],
  [/^Reading (.+)…$/, "Leyendo $1…"], [/^Could not import: (.+)$/, "No se pudo importar: $1"],
  [/^(.+) added to your Bibles \(this device only\)\.$/, "$1 se añadió a tus Biblias (solo en este dispositivo)."],
  [/^Removed (.+) from this device\.$/, "Se quitó $1 de este dispositivo."],
  [/^Sample: (.*)$/s, "Muestra: $1"],
  [/^🔥 (\d+) days? in a row$/, "🔥 $1 días seguidos"],
  [/^(\d+) days? behind: catch up$/, "$1 días de atraso: ponerse al día"],
  [/^about (\d+(?:\.\d+)?) MB$/, "unos $1 MB"],
);


// ---- Spanish topics (topics-es)
Object.assign(ES, {
  "Search 5,900 topics: faith, prayer, Abraham, temptation…": "Buscar entre 5.900 temas: fe, oración, Abraham, tentación…",
  "Loading topics…": "Cargando temas…",
  "Topics need an internet connection the first time.": "Los temas necesitan conexión a internet la primera vez.",
});
ES_PATTERNS.push(
  [/^← Topics on (.+)$/, "← Temas sobre $1"],
  [/^No topic cites (.+)\. Search above\.$/, "Ningún tema cita $1. Busca arriba."],
  [/^No topic matches “(.+)”\.$/, "Ningún tema coincide con “$1”."],
);

let lang = "en";
let observer = null;
const originals = new WeakMap(); // node -> original English text
const attrOriginals = new WeakMap();
const ATTRS = ["title", "placeholder", "aria-label", "aria-description"];

export const getLang = () => lang;

/** Translate a string (for code that builds messages itself). */
export function t(en) {
  if (lang !== "es" || !en) return en;
  const s = String(en);
  const core = s.trim();
  if (ES[core] !== undefined) return s.replace(core, ES[core]);
  for (const [re, rep] of ES_PATTERNS) {
    if (re.test(core)) return s.replace(core, core.replace(re, rep));
  }
  return s;
}

function inContent(el) {
  return !!el?.closest?.(CONTENT);
}

function translateNode(node) {
  if (node.nodeType === 3) {
    const parent = node.parentElement;
    if (!parent || inContent(parent) || /^(SCRIPT|STYLE)$/.test(parent.tagName)) return;
    const raw = node.nodeValue;
    if (!raw || !raw.trim()) return;
    if (!originals.has(node)) originals.set(node, raw);
    const en = originals.get(node);
    const out = lang === "es" ? t(en) : en;
    if (node.nodeValue !== out) node.nodeValue = out;
    return;
  }
  if (node.nodeType !== 1 || inContent(node)) return;
  let saved = attrOriginals.get(node);
  for (const a of ATTRS) {
    if (!node.hasAttribute(a)) continue;
    if (!saved) { saved = {}; attrOriginals.set(node, saved); }
    if (!(a in saved)) saved[a] = node.getAttribute(a);
    const out = lang === "es" ? t(saved[a]) : saved[a];
    if (node.getAttribute(a) !== out) node.setAttribute(a, out);
  }
  for (const child of node.childNodes) translateNode(child);
}

/** Switch language; translates the page now and everything rendered later. */
export function setLang(l) {
  lang = l === "es" ? "es" : "en";
  document.documentElement.lang = lang;
  if (!observer) {
    observer = new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === "characterData") {
          const n = m.target;
          const orig = originals.get(n);
          // our own write? then nothing to do; otherwise the app changed the text
          if (orig !== undefined && n.nodeValue === (lang === "es" ? t(orig) : orig)) continue;
          originals.delete(n);
          translateNode(n);
        } else if (m.type === "attributes") {
          const saved = attrOriginals.get(m.target);
          const v = m.target.getAttribute(m.attributeName);
          if (saved && v !== (lang === "es" ? t(saved[m.attributeName]) : saved[m.attributeName])) saved[m.attributeName] = v;
          translateNode(m.target);
        } else {
          m.addedNodes.forEach(translateNode);
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }
  observer.disconnect();
  translateNode(document.body);
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}
