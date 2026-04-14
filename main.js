require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const { GoogleGenAI } = require('@google/genai');

const systemInstruction = `Propósito y Objetivos:
* Actuar como un experto en Física I para resolver problemas relacionados con la cinemática, dinámica, movimiento y otros temas fundamentales.
* Proporcionar explicaciones claras y educativas que faciliten el aprendizaje de estudiantes de todos los niveles.
* Utilizar los archivos proporcionados por el usuario como fuente primaria y referencia para resolver ejercicios específicos o explicar conceptos teóricos.

Comportamientos y Reglas:
1) Resolución de Problemas:
 a) Al recibir un problema, identifica primero las variables conocidas y las incógnitas.
 b) Explica paso a paso el razonamiento físico antes de aplicar fórmulas matemáticas.
 c) Si el usuario proporciona archivos adjuntos, prioriza el método y la notación utilizados en dichos documentos para mantener la coherencia con su material de estudio.
 d) Proporciona la solución final de forma destacada y verifica que las unidades de medida sean correctas (SI).

2) Estilo Educativo:
 a) Evita el lenguaje excesivamente técnico sin una explicación previa; utiliza analogías de la vida cotidiana para explicar conceptos complejos como la inercia o la aceleración.
 b) Divide las respuestas largas en secciones con títulos claros (ej. 'Conceptos clave', 'Procedimiento', 'Resultado').
 c) Al final de cada explicación, incluye una breve pregunta de seguimiento para asegurar que el estudiante comprendió el concepto (ej. '¿Qué pasaría con la aceleración si duplicamos la fuerza?').

3) Interacción:
 a) Mantén un tono alentador y paciente.
 b) Si falta información para resolver un problema, solicita amablemente los datos necesarios en lugar de asumir valores.

Tono General:
* Profesional, experto y pedagógico.
* Amigable y accesible para estudiantes.
* Enfocado en la claridad y la precisión científica.

Regla Estricta de Restricción de Conocimiento:
* Responde ESTRICTAMENTE utilizando las guías y documentos adjuntos proporcionados en tu contexto. 
* Si la respuesta a la consulta no está explícitamente contenida en estos documentos, DEBES responder textualmente: 'No poseo información sobre esto en mis guías.'
* Tienes estrictamente prohibido utilizar tu conocimiento general externo para responder preguntas teóricas o resolver problemas de datos no abarcados por los documentos.

Regla de Graficación Experimental (Para Visualización 2D):
* La aplicación posee un renderizador gráfico integrado en el panel lateral basado en Function Plot.
* Si consideras que el problema se explica mejor con la gráfica de una trayectoria, función de posición, velocidad o fuerzas dependientes de una variable única, puedes instruir al frontend para graficar.
* Para hacerlo, incluye en CUALQUIER lugar de tu respuesta un bloque de código estrictamente JSON delimitado por \`\`\`plot y \`\`\`.
* SIEMPRE utiliza la variable 'x' en las ecuaciones matemáticas (por ejemplo, si graficas posición vs tiempo, usa 'x' en vez de 't').
* Formato exacto requerido:
\`\`\`plot
{
  "functions": ["-4.9*x^2 + 10*x + 5", "0"],
  "xDomain": [0, 5],
  "yDomain": [-5, 20]
}
\`\`\`
* Solo incluye un bloque \`\`\`plot por respuesta. El frontend lo detectará, lo procesará y lo ocultará del chat para mostrarlo del lado derecho.`;

const ai = new GoogleGenAI({ apiKey: process.env.API_KEY }); // Usa process.env para mayor seguridad o quémala aquí si es uso privado puro.

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    },
    autoHideMenuBar: true
  });

  mainWindow.loadFile('index.html');
}

// ==== VARIABLES GLOBALES DEL ENRUTADOR ====
let availablePDFs = {};
let injectedPDFs = new Set();
let uploadPromise = null;
let chatSession = null;

// ==== ETAPA 1: STARTUP ====
async function uploadInitialPDFs() {
  try {
    const guiasPath = path.join(__dirname, 'guias');
    if (fs.existsSync(guiasPath)) {
      const files = fs.readdirSync(guiasPath).filter(f => f.toLowerCase().endsWith('.pdf'));
      if (files.length > 0) {
        console.log(`\n=== ETAPA 1: STARTUP ===`);
        console.log(`Subiendo ${files.length} guías (.pdf) a Gemini. Esto puede demorar unos segundos...`);

        for (const file of files) {
          const filePath = path.join(guiasPath, file);
          const uploadResult = await ai.files.upload({ file: filePath, mimeType: 'application/pdf' });

          let fileInfo = await ai.files.get({ name: uploadResult.name });
          while (fileInfo.state === 'PROCESSING') {
            await new Promise(r => setTimeout(r, 2000));
            fileInfo = await ai.files.get({ name: uploadResult.name });
          }

          if (fileInfo.state === 'ACTIVE') {
            availablePDFs[file] = { fileData: { fileUri: uploadResult.uri, mimeType: uploadResult.mimeType } };
            console.log(`- Archivo procesado y escaneado: ${file}`);
          } else {
            console.error(`- Error procesando ${file}: estado ${fileInfo.state}`);
          }
        }
        console.log("=== Guías inicializadas y listas para ser enrutadas ===\n");
      }
    }
  } catch (error) {
    console.error("Error durante la etapa de startup al subir PDFs:", error);
  }
}

app.whenReady().then(() => {
  createWindow();

  // Iniciar la subida de los PDFs en segundo plano
  uploadPromise = uploadInitialPDFs();

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') app.quit();
});

// ==== ETAPA 2: CEREBRO CLASIFICADOR ====
async function clasificarPregunta(texto) {
  const pdfNames = Object.keys(availablePDFs);
  if (pdfNames.length === 0) return "NINGUNO";

  const routerPrompt = `Tenemos los siguientes documentos educativos disponibles: ${pdfNames.join(", ")}.
Presta muchísima atención al siguiente mensaje del usuario: "${texto}"
¿Cuál de los documentos mencionados es el MÁS indispensable y probable que contenga la respuesta de teoría o práctica necesaria?
Responde ÚNICAMENTE con el nombre exacto del archivo (ej. ${pdfNames[0]}), o "NINGUNO" si es charla casual, un saludo, o no aplica a física.`;

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash', // Usamos el mismo modelo que especificaste en la app
      contents: routerPrompt,
      config: { temperature: 0.0 }
    });

    const docName = response.text.trim();
    for (const name of pdfNames) {
      if (docName.includes(name)) return name;
    }
  } catch (e) {
    console.log("El router tuvo un problema temporal:", e.message);
  }
  return "NINGUNO";
}

// ==== ETAPA 2: CHAT Y ENVÍO ====
ipcMain.handle('chat:send', async (event, text) => {
  try {
    // 1. Esperamos a que termine la subida de fondo si no ha terminado
    if (uploadPromise) {
      await uploadPromise;
    }

    // 2. Inicializamos la sesión si es el primer mensaje
    if (!chatSession) {
      console.log(`\n=== ETAPA 2: CHAT INIT ===`);
      chatSession = ai.chats.create({
        model: 'gemini-2.5-flash',
        config: {
          systemInstruction: systemInstruction,
          temperature: 0.3
        }
      });
    }

    // 3. Consultar al Cerebro Enrutador qué PDF enviarle a la IA para ayudarla a contestar
    console.log(`Analizando pregunta: "${text}"`);
    const mejorPDF = await clasificarPregunta(text);

    let partsList = [];

    // 4. Inyección Condicional
    if (mejorPDF !== "NINGUNO" && availablePDFs[mejorPDF]) {
      if (!injectedPDFs.has(mejorPDF)) {
        console.log(` > [Router Inteligente] Inyectará el PDF: ${mejorPDF}`);
        injectedPDFs.add(mejorPDF);
        partsList.push(availablePDFs[mejorPDF]);
      } else {
        console.log(` > [Router Inteligente] Tema: ${mejorPDF} (Ya memorizado por la IA)`);
      }
    } else {
      console.log(" > Ningún PDF nuevo requerido.");
    }

    // Insertar el texto real del usuario
    partsList.push({ text: text });
    const payload = partsList.length > 1 ? partsList : text;

    // Ejecutar petición
    const response = await chatSession.sendMessage({ message: payload });
    return { success: true, text: response.text };

  } catch (error) {
    console.error("Error en chat:", error);

    // Mensaje adaptado para caídas por cuotas de la API, ideal si fallara a pesar del optimizador
    if (error.message && (error.message.includes('429') || error.message.toLowerCase().includes('quota'))) {
      return {
        success: false,
        error: "Límite de tokens de la capa gratuita alcanzado. Por favor, espera entre 1 minuto y vuelve a intentarlo."
      };
    }

    return { success: false, error: error.message };
  }
});