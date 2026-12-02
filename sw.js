// Service worker minimum supaya Zak Financial boleh dipasang sebagai app (PWA).
// SENGAJA tiada cache dan tiada pengendali fetch: app & data kewangan sentiasa terus dari rangkaian,
// jadi tiada risiko versi lama tersangkut atau data tersimpan dalam peranti.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
