// File d'attente des calculs de mot de passe demandés par les visiteurs. bcrypt est lent exprès (environ 0,2 s) : un seul
// calcul à la fois, par petites tranches, pour que le site continue de répondre aux autres (votes en cours) quand beaucoup
// de membres se connectent en même temps. Un visiteur qui part (page rechargée, téléphone verrouillé) perd aussitôt sa place :
// sinon, chaque page rechargée allongerait l'attente de tous les autres, et des demandes abandonnées s'accumuleraient.
const { HttpError } = require('./http');

const line = new Set(); // dans l'ordre d'arrivée
let busy = false;

async function serve() {
  if (busy) return;
  busy = true;
  for (const job of line) { // les nouveaux arrivés, ajoutés à la fin, sont parcourus aussi
    line.delete(job);
    await job();
  }
  busy = false;
}

/** Fait `work` quand vient le tour du visiteur qui attend la réponse `res`. `computing` : son calcul a commencé (voir rateLimiter). */
function inTurn(res, work) {
  return new Promise((resolve, reject) => {
    const gone = () => reject(new HttpError(499, 'Connexion coupée.')); // personne ne lira cette réponse
    if (res.req.socket.destroyed) return gone();
    const job = async () => {
      res.locals.computing = true;
      try { resolve(await work()); } catch (err) { reject(err); }
    };
    res.once('close', () => { if (line.delete(job)) gone(); });
    line.add(job);
    serve();
  });
}

module.exports = { inTurn };
