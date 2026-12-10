'use strict';
const QRCode = require('qrcode');

async function selectPhoneOrQr(ui) {
  const method = await ui.chooseMethod();
  if (method === 'qr') {
    ui.report('Получаю QR-код для входа. Запрашивать код сообщением не требуется.');
    const error = new Error('RESTART_AUTH_WITH_QR');
    error.errorMessage = 'RESTART_AUTH_WITH_QR';
    throw error;
  }
  const phone = (await ui.ask('Номер телефона с кодом страны (+7…): ')).replace(/[\s()-]/g, '');
  ui.report('Номер принят. Ожидаю результат запроса кода у Telegram…');
  return phone;
}

async function createQrImage(token) {
  if (!Buffer.isBuffer(token) || !token.length) throw new Error('QR_TOKEN_INVALID');
  const url = `tg://login?token=${token.toString('base64url')}`;
  return QRCode.toDataURL(url, { errorCorrectionLevel: 'M', width: 320, margin: 4,
    color: { dark: '#000000ff', light: '#ffffffff' } });
}
module.exports = { selectPhoneOrQr, createQrImage };
