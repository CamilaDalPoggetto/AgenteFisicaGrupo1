const chatHistory = document.getElementById('chat-history');
const messageInput = document.getElementById('message-input');
const sendBtn = document.getElementById('send-btn');
let isWaiting = false;
let currentPlotData = null; // Guardar datos del gráfico actual para redimensionar

function renderPlot(plotData) {
  try {
    const data = JSON.parse(plotData);
    const fns = data.functions.map(f => ({ fn: f }));
    currentPlotData = {
      target: '#plot-container',
      width: document.getElementById('plot-container').clientWidth,
      height: document.getElementById('plot-container').clientHeight,
      grid: true,
      data: fns,
      xAxis: { domain: data.xDomain || [-10, 10] },
      yAxis: { domain: data.yDomain || [-10, 10] }
    };
    
    // Limpiar el mensaje de placeholder y renderizar
    document.getElementById('plot-container').innerHTML = '';
    functionPlot(currentPlotData);
  } catch (error) {
    console.error("Error al renderizar el gráfico:", error);
  }
}

// Redibujar en resize para mantenerlo responsivo
window.addEventListener('resize', () => {
  if (currentPlotData) {
    currentPlotData.width = document.getElementById('plot-container').clientWidth;
    currentPlotData.height = document.getElementById('plot-container').clientHeight;
    document.getElementById('plot-container').innerHTML = '';
    functionPlot(currentPlotData);
  }
});

function addMessage(text, role) {
  const msgDiv = document.createElement('div');
  msgDiv.className = `message ${role}-message`;
  const bubbleDiv = document.createElement('div');
  bubbleDiv.className = 'bubble';
  
  if (role === 'ai') {
    // Buscar bloques de código plot
    const plotRegex = /```plot\s*\n([\s\S]*?)\n```/g;
    let match;
    let foundPlot = false;
    let cleanText = text;

    while ((match = plotRegex.exec(text)) !== null) {
      foundPlot = true;
      renderPlot(match[1]);
      // Reemplazar el bloque con una nota para que la IA sepa (el usuario) que generó un gráfico
      cleanText = cleanText.replace(match[0], '*[El tutor ha generado un gráfico en el panel derecho inspirado en este problema]*');
    }

    // Renderiza la respuesta usando marked
    bubbleDiv.innerHTML = marked.parse(cleanText);
  } else {
    // Escapa el HTML del usuario para evitar XSS si se inyecta html
    bubbleDiv.textContent = text;
  }
  
  msgDiv.appendChild(bubbleDiv);
  chatHistory.appendChild(msgDiv);
  scrollToBottom();
}

function showTyping() {
  const typingDiv = document.createElement('div');
  typingDiv.className = 'typing-indicator';
  typingDiv.id = 'typing-indicator';
  typingDiv.style.display = 'block';
  typingDiv.innerHTML = '<span></span><span></span><span></span>';
  chatHistory.appendChild(typingDiv);
  scrollToBottom();
}

function hideTyping() {
  const typing = document.getElementById('typing-indicator');
  if (typing) {
    typing.remove();
  }
}

function scrollToBottom() {
  chatHistory.scrollTop = chatHistory.scrollHeight;
}

// Auto resize textarea
messageInput.addEventListener('input', function() {
  this.style.height = '52px';
  this.style.height = (this.scrollHeight) + 'px';
  if(this.value === '') {
      this.style.height = '52px';
  }
});

async function handleSend() {
  const text = messageInput.value.trim();
  if (!text || isWaiting) return;

  messageInput.value = '';
  messageInput.style.height = '52px'; // Reset height
  addMessage(text, 'user');
  
  isWaiting = true;
  showTyping();

  try {
    const response = await window.electronAPI.sendMessage(text);
    hideTyping();
    if (response.success) {
      addMessage(response.text, 'ai');
    } else {
      addMessage('**Error:** ' + response.error, 'ai');
    }
  } catch (err) {
    hideTyping();
    addMessage('Lo siento, no pude conectarme con el servicio.', 'ai');
  } finally {
    isWaiting = false;
  }
}

sendBtn.addEventListener('click', handleSend);

messageInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    handleSend();
  }
});
