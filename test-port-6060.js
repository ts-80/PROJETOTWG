// const { Cam } = require('onvif');

// const config = {
//     hostname: '172.32.10.192',
//     port: 6060, // Porta específica da TWG
//     username: 'admin',
//     password: 'T33299212'
// };

// console.log(`Testando conexão ONVIF na porta ${config.port}...`);

// const cam = new Cam(config, async (err) => {
//     if (err) {
//         console.error(`❌ ERRO ONVIF (porta ${config.port}):`, err.message);
        
//         // Tentar porta 80
//         console.log('Tentando porta 80...');
//         const cam80 = new Cam({ ...config, port: 80 }, (err80) => {
//             if (err80) {
//                 console.error('❌ ERRO ONVIF (porta 80):', err80.message);
//                 console.log('\nSugestões:');
//                 console.log('1. Verifique se a porta 6060 está aberta no firewall');
//                 console.log('2. Verifique credenciais');
//                 console.log('3. A câmera pode não suportar ONVIF');
//                 process.exit(1);
//             }
            
//             console.log('✅ Conexão ONVIF bem sucedida na porta 80!');
//             getDeviceInfo(cam80);
//         });
        
//         return;
//     }
    
//     console.log(`✅ Conexão ONVIF bem sucedida na porta ${config.port}!`);
//     getDeviceInfo(cam);
// });

// function getDeviceInfo(camera) {
//     camera.getDeviceInformation((err, info) => {
//         if (err) {
//             console.error('Erro ao obter informações:', err.message);
//             return;
//         }
        
//         console.log('\n📊 Informações da Câmera:');
//         console.log('Manufacturer:', info.manufacturer);
//         console.log('Model:', info.model);
//         console.log('Firmware:', info.firmwareVersion);
//         console.log('Serial:', info.serialNumber);
        
//         // Testar eventos
//         camera.createPullPointSubscription((err2, subscription) => {
//             if (err2) {
//                 console.log('\n⚠️  Eventos ONVIF não disponíveis:', err2.message);
//             } else {
//                 console.log('\n✅ Eventos ONVIF disponíveis!');
//                 subscription.unsubscribe();
//             }
            
//             process.exit(0);
//         });
//     });
// }