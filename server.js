const express = require('express');
const http = require('http');
const { Cam } = require('onvif');
const winston = require('winston');
const axios = require('axios');
require('dotenv').config();

// Configurações
const PORT = process.env.PORT || 3000;
const ONVIF_PORT = 80; // PORTA ESPECÍFICA DA TWG

// Logger
const logger = winston.createLogger({
    level: process.env.LOG_LEVEL || 'info',
    format: winston.format.combine(
        winston.format.timestamp(),
        winston.format.json()
    ),
    transports: [
        new winston.transports.File({ 
            filename: 'logs/twg-onvif.log' 
        }),
        new winston.transports.Console({
            format: winston.format.simple()
        })
    ]
});

// Inicialização
const app = express();
const server = http.createServer(app);

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Armazenamento
const cameras = new Map();
const alarms = [];
const subscriptions = new Map();

// ============ FUNÇÕES ONVIF COM PORTA 6060 ============

/**
 * Conectar à câmera TWG via ONVIF na porta 6060
 */
async function connectToTWGCamera(config) {
    return new Promise((resolve, reject) => {
        const { hostname, username, password, name = hostname } = config;
        
        logger.info(`Conectando à câmera TWG: ${hostname}:${ONVIF_PORT}`);
        
        const cam = new Cam({
            hostname,
            port: ONVIF_PORT, // PORTA 6060
            username,
            password,
            timeout: 15000,
            preserveAddress: false
        }, async (err) => {
            if (err) {
                logger.error(`Erro ONVIF ${hostname}:${ONVIF_PORT}: ${err.message}`);
                
                // Tentar porta 80 como fallback
                if (err.message.includes('6060')) {
                    logger.info(`Tentando porta 80 como fallback...`);
                    return tryPort80(config, resolve, reject);
                }
                
                return reject(err);
            }
            
            try {
                // Obter informações da câmera
                const deviceInfo = await getDeviceInfo(cam);
                
                const cameraData = {
                    id: config.id || `twg-${Date.now()}`,
                    cam,
                    config: { ...config, port: ONVIF_PORT },
                    info: deviceInfo,
                    connectedAt: new Date().toISOString(),
                    status: 'connected',
                    subscription: null
                };
                
                cameras.set(cameraData.id, cameraData);
                logger.info(`✅ Câmera TWG conectada: ${hostname}:${ONVIF_PORT}`);
                
                // Configurar eventos ONVIF
                await setupONVIFEvents(cameraData);
                
                resolve(cameraData);
            } catch (error) {
                reject(error);
            }
        });
    });
}

/**
 * Tentar conexão na porta 80
 */
function tryPort80(config, resolve, reject) {
    const { hostname, username, password, name = hostname } = config;
    
    const cam = new Cam({
        hostname,
        port: 80, // Porta padrão
        username,
        password,
        timeout: 10000
    }, async (err) => {
        if (err) {
            logger.error(`Erro ONVIF ${hostname}:80: ${err.message}`);
            return reject(new Error(`Falha em ambas as portas (6060 e 80): ${err.message}`));
        }
        
        try {
            const deviceInfo = await getDeviceInfo(cam);
            
            const cameraData = {
                id: config.id || `twg-${Date.now()}`,
                cam,
                config: { ...config, port: 80 },
                info: deviceInfo,
                connectedAt: new Date().toISOString(),
                status: 'connected',
                subscription: null
            };
            
            cameras.set(cameraData.id, cameraData);
            logger.info(`✅ Câmera TWG conectada na porta 80: ${hostname}`);
            
            await setupONVIFEvents(cameraData);
            resolve(cameraData);
        } catch (error) {
            reject(error);
        }
    });
}

/**
 * Obter informações do dispositivo
 */
function getDeviceInfo(cam) {
    return new Promise((resolve, reject) => {
        cam.getDeviceInformation((err, info) => {
            if (err) return reject(err);
            
            // Obter também capabilities
            cam.getCapabilities((err2, capabilities) => {
                if (err2) return reject(err2);
                
                // Obter URI do stream
                cam.getStreamUri({ protocol: 'RTSP' }, (err3, stream) => {
                    if (err3) {
                        resolve({
                            device: info,
                            capabilities,
                            streamUri: null
                        });
                    } else {
                        resolve({
                            device: info,
                            capabilities,
                            streamUri: stream.uri,
                            profiles: capabilities.media?.profiles || []
                        });
                    }
                });
            });
        });
    });
}

/**
 * Configurar eventos ONVIF
 */
async function setupONVIFEvents(cameraData) {
    return new Promise((resolve, reject) => {
        cameraData.cam.createPullPointSubscription((err, subscription) => {
            if (err) {
                logger.error(`Erro ao criar subscription: ${err.message}`);
                
                // Tentar método alternativo
                return tryAlternativeEventSetup(cameraData, resolve, reject);
            }
            
            cameraData.subscription = subscription;
            subscriptions.set(cameraData.id, subscription);
            
            // Iniciar pool de eventos
            startEventPolling(cameraData);
            
            logger.info(`📡 Eventos ONVIF configurados para ${cameraData.config.hostname}`);
            resolve(cameraData);
        });
    });
}

/**
 * Método alternativo para eventos
 */
function tryAlternativeEventSetup(cameraData, resolve, reject) {
    logger.info(`Tentando método alternativo para eventos...`);
    
    // Para algumas TWG, podemos usar GetEventProperties
    cameraData.cam.getEventProperties((err, props) => {
        if (err) {
            logger.warn(`Eventos ONVIF não disponíveis: ${err.message}`);
            
            // Mesmo sem eventos, consideramos conectada
            cameraData.eventsAvailable = false;
            resolve(cameraData);
        } else {
            logger.info(`Event properties: ${JSON.stringify(props)}`);
            
            // Iniciar polling manual
            startManualPolling(cameraData);
            resolve(cameraData);
        }
    });
}

/**
 * Polling de eventos ONVIF
 */
function startEventPolling(cameraData) {
    const pollEvents = () => {
        cameraData.subscription.pullMessages((err, data) => {
            if (err) {
                logger.error(`Erro ao buscar eventos: ${err.message}`);
                setTimeout(() => pollEvents(), 5000);
                return;
            }
            
            if (data?.notificationMessage) {
                processONVIFEvents(cameraData, data.notificationMessage);
            }
            
            // Próxima verificação em 1 segundo
            setTimeout(() => pollEvents(), 1000);
        });
    };
    
    pollEvents();
}

/**
 * Polling manual para câmeras sem subscription
 */
function startManualPolling(cameraData) {
    const pollInterval = setInterval(() => {
        checkDigitalInputs(cameraData);
    }, 2000);
    
    cameraData.manualPoll = pollInterval;
}

/**
 * Verificar inputs digitais manualmente
 */
async function checkDigitalInputs(cameraData) {
    try {
        cameraData.cam.getDigitalInputs((err, inputs) => {
            if (err) {
                logger.debug(`Não foi possível obter inputs: ${err.message}`);
                return;
            }
            
            // Processar inputs
            if (inputs && inputs.length > 0) {
                processDigitalInputs(cameraData, inputs);
            }
        });
    } catch (error) {
        logger.error(`Erro ao verificar inputs: ${error.message}`);
    }
}

/**
 * Processar eventos ONVIF
 */
function processONVIFEvents(cameraData, events) {
    if (!Array.isArray(events)) {
        events = [events];
    }
    
    events.forEach(event => {
        const alarm = parseONVIFEvent(cameraData, event);
        
        if (alarm) {
            // Adicionar ao histórico
            alarms.unshift(alarm);
            if (alarms.length > 1000) alarms.pop();
            
            // Log
            logger.info(`🚨 ONVIF ALARME: ${cameraData.id} - ${alarm.type}`);
            
            // Enviar webhooks
            sendWebhooks(alarm);
            
            // Emitir via HTTP (para clientes conectados)
            broadcastAlarm(alarm);
        }
    });
}

/**
 * Processar inputs digitais
 */
function processDigitalInputs(cameraData, inputs) {
    // Armazenar estado anterior
    if (!cameraData.lastInputs) {
        cameraData.lastInputs = {};
    }
    
    inputs.forEach(input => {
        const token = input.token;
        const state = input.state || false;
        const lastState = cameraData.lastInputs[token];
        
        // Verificar mudança
        if (lastState !== undefined && lastState !== state) {
            const alarm = {
                id: `io-${Date.now()}-${token}`,
                cameraId: cameraData.id,
                cameraName: cameraData.config.name,
                type: 'digital_input',
                severity: state ? 'warning' : 'info',
                message: `Input ${token} ${state ? 'ATIVADO' : 'DESATIVADO'}`,
                timestamp: new Date().toISOString(),
                details: {
                    token,
                    state,
                    oldState: lastState,
                    name: input.name || `Input ${token}`
                }
            };
            
            // Adicionar ao histórico
            alarms.unshift(alarm);
            if (alarms.length > 1000) alarms.pop();
            
            logger.info(`🔌 I/O CHANGE: ${cameraData.id} - ${token}: ${lastState} → ${state}`);
            
            // Enviar webhooks
            sendWebhooks(alarm);
            broadcastAlarm(alarm);
        }
        
        // Atualizar estado anterior
        cameraData.lastInputs[token] = state;
    });
}

/**
 * Parse evento ONVIF
 */
function parseONVIFEvent(cameraData, event) {
    try {
        const topic = event.topic?._ || 'Unknown';
        const time = event.utcTime || new Date().toISOString();
        
        // Determinar tipo
        let type = 'unknown';
        let severity = 'info';
        
        if (topic.includes('Motion')) {
            type = 'motion';
            severity = 'warning';
        } else if (topic.includes('LineDetector')) {
            type = 'line_crossed';
            severity = 'warning';
        } else if (topic.includes('DigitalInput')) {
            type = 'digital_input';
            severity = 'info';
        } else if (topic.includes('VideoSourceLoss')) {
            type = 'video_loss';
            severity = 'error';
        } else if (topic.includes('Tamper')) {
            type = 'tamper';
            severity = 'error';
        }
        
        // Extrair dados
        let details = {};
        let state = null;
        
        if (event.data?.SimpleItem) {
            const items = Array.isArray(event.data.SimpleItem) 
                ? event.data.SimpleItem 
                : [event.data.SimpleItem];
            
            items.forEach(item => {
                if (item.Name === 'State' || item.Name === 'LogicalState') {
                    state = item.Value === 'true' || item.Value === '1';
                }
                details[item.Name] = item.Value;
            });
        }
        
        return {
            id: `onvif-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
            cameraId: cameraData.id,
            cameraName: cameraData.config.name,
            timestamp: time,
            type,
            severity,
            topic,
            state,
            details,
            source: 'onvif'
        };
    } catch (error) {
        logger.error(`Erro ao parsear evento: ${error.message}`);
        return null;
    }
}

/**
 * Enviar para webhooks
 */
async function sendWebhooks(alarm) {
    const webhookUrls = process.env.WEBHOOK_URLS 
        ? process.env.WEBHOOK_URLS.split(',').map(url => url.trim()).filter(url => url)
        : [];
    
    for (const url of webhookUrls) {
        try {
            await axios.post(url, alarm, {
                timeout: 5000,
                headers: {
                    'Content-Type': 'application/json',
                    'User-Agent': 'TWG-ONVIF-Server/1.0'
                }
            });
            logger.info(`📤 Webhook enviado: ${url}`);
        } catch (error) {
            logger.error(`❌ Erro webhook ${url}: ${error.message}`);
        }
    }
}

/**
 * Broadcast para clientes HTTP
 */
function broadcastAlarm(alarm) {
    // Implementar WebSocket se necessário
    // Por enquanto apenas log
}

// ============ ROTAS DA API ============

// Status
app.get('/', (req, res) => {
    res.json({
        name: 'TWG ONVIF Server (Port 6060)',
        version: '1.0.0',
        status: 'running',
        onvifPort: ONVIF_PORT,
        cameras: Array.from(cameras.values()).map(c => ({
            id: c.id,
            name: c.config.name,
            hostname: c.config.hostname,
            port: c.config.port,
            status: c.status,
            connectedAt: c.connectedAt,
            eventsAvailable: !!c.subscription
        })),
        alarms: alarms.length
    });
});

// Conectar à câmera TWG
app.post('/connect', async (req, res) => {
    try {
        const { hostname, username, password, name, port = ONVIF_PORT } = req.body;
        
        if (!hostname || !username || !password) {
            return res.status(400).json({
                success: false,
                error: 'hostname, username e password são obrigatórios'
            });
        }
        
        const config = {
            hostname,
            port,
            username,
            password,
            name: name || hostname
        };
        
        const camera = await connectToTWGCamera(config);
        
        res.json({
            success: true,
            message: `Câmera conectada na porta ${camera.config.port}`,
            camera: {
                id: camera.id,
                name: camera.config.name,
                hostname: camera.config.hostname,
                port: camera.config.port,
                status: camera.status,
                info: camera.info.device,
                eventsAvailable: !!camera.subscription
            }
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            error: error.message,
            suggestion: 'Verifique se a porta 6060 está aberta e credenciais corretas'
        });
    }
});

// Testar conexão ONVIF
app.post('/test-onvif', async (req, res) => {
    const { hostname, username, password, port = ONVIF_PORT } = req.body;
    
    if (!hostname || !username) {
        return res.status(400).json({
            success: false,
            error: 'hostname e username são obrigatórios'
        });
    }
    
    try {
        // Tentar ONVIF primeiro
        const camera = await testONVIFConnection(hostname, port, username, password);
        
        res.json({
            success: true,
            method: 'onvif',
            port: camera.port,
            device: camera.device,
            message: 'Conexão ONVIF bem sucedida'
        });
    } catch (onvifError) {
        // Se ONVIF falhar, tentar HTTP
        try {
            const httpResult = await testHTTPConnection(hostname, username, password);
            
            res.json({
                success: true,
                method: 'http',
                httpStatus: httpResult.status,
                message: 'Conexão HTTP bem sucedida (ONVIF falhou)',
                onvifError: onvifError.message
            });
        } catch (httpError) {
            res.status(500).json({
                success: false,
                error: 'Ambos métodos falharam',
                onvifError: onvifError.message,
                httpError: httpError.message,
                suggestion: 'Verifique IP, porta 6060, usuário e senha'
            });
        }
    }
});

// Testar conexão ONVIF
function testONVIFConnection(hostname, port, username, password) {
    return new Promise((resolve, reject) => {
        const cam = new Cam({
            hostname,
            port,
            username,
            password,
            timeout: 10000
        }, (err) => {
            if (err) return reject(err);
            
            cam.getDeviceInformation((err2, info) => {
                if (err2) return reject(err2);
                resolve({ device: info, port });
            });
        });
    });
}

// Testar conexão HTTP
async function testHTTPConnection(hostname, username, password) {
    const response = await axios.get(`http://${hostname}`, {
        timeout: 5000,
        auth: { username, password }
    });
    return response;
}

// Listar câmeras
app.get('/cameras', (req, res) => {
    const cameraList = Array.from(cameras.values()).map(camera => ({
        id: camera.id,
        name: camera.config.name,
        hostname: camera.config.hostname,
        port: camera.config.port,
        status: camera.status,
        connectedAt: camera.connectedAt,
        manufacturer: camera.info?.device?.manufacturer,
        model: camera.info?.device?.model,
        eventsAvailable: !!camera.subscription,
        lastInputs: camera.lastInputs || {}
    }));
    
    res.json({
        success: true,
        count: cameraList.length,
        cameras: cameraList
    });
});

// Obter informações da câmera
app.get('/cameras/:id/info', (req, res) => {
    const camera = cameras.get(req.params.id);
    
    if (!camera) {
        return res.status(404).json({
            success: false,
            error: 'Câmera não encontrada'
        });
    }
    
    res.json({
        success: true,
        camera: {
            id: camera.id,
            config: camera.config,
            info: camera.info,
            status: camera.status,
            subscription: !!camera.subscription
        }
    });
});

// Obter inputs digitais
app.get('/cameras/:id/inputs', (req, res) => {
    const camera = cameras.get(req.params.id);
    
    if (!camera) {
        return res.status(404).json({
            success: false,
            error: 'Câmera não encontrada'
        });
    }
    
    camera.cam.getDigitalInputs((err, inputs) => {
        if (err) {
            return res.json({
                success: true,
                available: false,
                message: err.message,
                inputs: []
            });
        }
        
        res.json({
            success: true,
            available: true,
            inputs: inputs || []
        });
    });
});

// Histórico de alarmes
app.get('/alarms', (req, res) => {
    const limit = parseInt(req.query.limit) || 50;
    const cameraId = req.query.cameraId;
    const type = req.query.type;
    
    let filtered = [...alarms];
    
    if (cameraId) {
        filtered = filtered.filter(a => a.cameraId === cameraId);
    }
    
    if (type) {
        filtered = filtered.filter(a => a.type === type);
    }
    
    filtered = filtered.slice(0, limit);
    
    res.json({
        success: true,
        count: filtered.length,
        total: alarms.length,
        alarms: filtered
    });
});

// Configurar webhook
app.post('/webhook', (req, res) => {
    const { url, name = 'TWG Webhook' } = req.body;
    
    if (!url) {
        return res.status(400).json({
            success: false,
            error: 'URL é obrigatória'
        });
    }
    
    const current = process.env.WEBHOOK_URLS 
        ? process.env.WEBHOOK_URLS.split(',')
        : [];
    
    if (!current.includes(url)) {
        current.push(url);
        process.env.WEBHOOK_URLS = current.join(',');
    }
    
    res.json({
        success: true,
        message: 'Webhook configurado',
        url,
        total: current.length
    });
});

// Simular alarme
app.post('/simulate', (req, res) => {
    const { cameraId = 'sim-camera', type = 'motion' } = req.body;
    
    const alarm = {
        id: `sim-${Date.now()}`,
        cameraId,
        cameraName: 'Camera Simulada',
        timestamp: new Date().toISOString(),
        type,
        severity: 'warning',
        message: `Alarme simulado: ${type}`,
        details: { simulated: true },
        source: 'simulation'
    };
    
    alarms.unshift(alarm);
    
    // Enviar webhook
    sendWebhooks(alarm);
    
    res.json({
        success: true,
        alarm
    });
});

// Health check
app.get('/health', (req, res) => {
    res.json({
        status: 'healthy',
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        cameras: cameras.size,
        alarms: alarms.length,
        onvifPort: ONVIF_PORT
    });
});

// Desconectar câmera
app.delete('/cameras/:id', (req, res) => {
    const camera = cameras.get(req.params.id);
    
    if (!camera) {
        return res.status(404).json({
            success: false,
            error: 'Câmera não encontrada'
        });
    }
    
    // Limpar subscription
    if (camera.subscription) {
        camera.subscription.unsubscribe();
        subscriptions.delete(req.params.id);
    }
    
    // Limpar polling manual
    if (camera.manualPoll) {
        clearInterval(camera.manualPoll);
    }
    
    cameras.delete(req.params.id);
    
    logger.info(`Câmera desconectada: ${camera.config.hostname}`);
    
    res.json({
        success: true,
        message: 'Câmera desconectada'
    });
});

// ============ INICIAR SERVIDOR ============

server.listen(PORT, () => {
    logger.info(`========================================`);
    logger.info(`🚀 Servidor TWG ONVIF (Porta ${ONVIF_PORT})`);
    logger.info(`📡 API: http://localhost:${PORT}`);
    logger.info(`🎯 Porta ONVIF: ${ONVIF_PORT}`);
    logger.info(`========================================`);
    
    // Conectar automaticamente se configurado
    if (process.env.AUTO_CONNECT === 'true') {
        connectDefaultCamera();
    }
});

// Conectar câmera padrão
async function connectDefaultCamera() {
    const hostname = process.env.CAMERA_HOST;
    const username = process.env.CAMERA_USER;
    const password = process.env.CAMERA_PASS;
    const port = process.env.CAMERA_PORT || ONVIF_PORT;
    
    if (hostname && username && password) {
        setTimeout(async () => {
            try {
                logger.info(`Conectando automaticamente: ${hostname}:${port}`);
                
                await connectToTWGCamera({
                    hostname,
                    port: parseInt(port),
                    username,
                    password,
                    name: process.env.CAMERA_NAME || 'TWG Camera'
                });
                
            } catch (error) {
                logger.error(`Conexão automática falhou: ${error.message}`);
            }
        }, 2000);
    }
}