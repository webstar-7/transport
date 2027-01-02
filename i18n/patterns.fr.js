// Sentences with numbers, dates or names in them (shared by the 8 business apps).
(function () {
  var MO = { Jan: 'janv.', Feb: 'févr.', Mar: 'mars', Apr: 'avr.', May: 'mai', Jun: 'juin', Jul: 'juil.', Aug: 'août', Sep: 'sept.', Oct: 'oct.', Nov: 'nov.', Dec: 'déc.' };
  var DAY = { Sun: 'dim.', Mon: 'lun.', Tue: 'mar.', Wed: 'mer.', Thu: 'jeu.', Fri: 'ven.', Sat: 'sam.' };
  var M = '(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)';
  var dates = function (s) { return s.replace(new RegExp('\\b(\\d{1,2}) ' + M + '\\b', 'g'), function (_, d, m) { return d + ' ' + MO[m]; }).replace(/\b(Sun|Mon|Tue|Wed|Thu|Fri|Sat)\b/g, function (d) { return DAY[d]; }); };
  var pl = function (n, one, many) { return n + ' ' + (Number(n) > 1 ? many : one); };
  window.NT_FR_PATTERNS = (window.NT_FR_PATTERNS || []).concat([
    // branches
    [/^Members who joined at (.+?)( \(\d+\))?$/, function (m) { return 'Membres inscrits à ' + m[1] + (m[2] || ''); }],
    [/^From (.+)$/, function (m) { return 'De ' + m[1]; }],
    [/^Price at this branch \((.+?)\)( \*)?$/, function (m) { return 'Prix dans cette succursale (' + m[1] + ')' + (m[2] || ''); }],
    [/^In stock here: (.+)$/, function (m) { return 'En stock ici : ' + m[1]; }],
    [/^Send to branch — (.+)$/, function (m) { return 'Envoyer à une succursale — ' + m[1]; }],
    [/^Two requests have the number (.+)\. Search by the patient’s name\.$/, function (m) { return 'Deux demandes portent le numéro ' + m[1] + '. Cherchez par le nom du patient.'; }],
    [/^Paid until (.+)$/, function (m) { return 'Payée jusqu’au ' + dates(m[1]); }],
    [/^(.+) is paused$/, function (m) { return m[1] + ' est en pause'; }],
    [/^Normal price (.+)$/, function (m) { return 'Prix normal ' + m[1]; }],
    [/^Only this branch changes\. Normal price: (.+)$/, function (m) { return 'Seule cette succursale change. Prix normal : ' + m[1]; }],
    [/^Selling price at this branch \((.+?)\)( \*)?$/, function (m) { return 'Prix de vente dans cette succursale (' + m[1] + ')' + (m[2] || ''); }],
    [/^Only (\d+) left of (.+)$/, function (m) { return 'Il ne reste que ' + m[1] + ' : ' + m[2]; }],
    [new RegExp('^(?:(Sun|Mon|Tue|Wed|Thu|Fri|Sat),? )?\\d{1,2} ' + M + '(?: \\d{4})?(?:,? \\d{1,2}:\\d{2})?$'), function (m) { return dates(m[0]); }],
    [/^Runs out in (\d+) days?$/, function (m) { return 'Expire dans ' + pl(m[1], 'jour', 'jours'); }],
    [/^Ran out (.+)$/, function (m) { return 'Expiré le ' + dates(m[1]); }],
    [/^Renew now · (.+)$/, function (m) { return 'Renouveler · ' + m[1]; }],
    [/^Good (morning|afternoon|evening),? (.+)$/, function (m) { return (m[1] === 'evening' ? 'Bonsoir' : m[1] === 'afternoon' ? 'Bon après-midi' : 'Bonjour') + ', ' + m[2]; }],
    [/^(\d+) (days?|weeks?|months?|years?)$/, function (m) { var u = { day: 'jour', days: 'jours', week: 'semaine', weeks: 'semaines', month: 'mois', months: 'mois', year: 'an', years: 'ans' }; return m[1] + ' ' + u[m[2]]; }],
    [/^(\d+) (items?|users?|messages?|results?|records?)$/, function (m) { var u = { item: 'article', items: 'articles', user: 'utilisateur', users: 'utilisateurs', message: 'message', messages: 'messages', result: 'résultat', results: 'résultats', record: 'enregistrement', records: 'enregistrements' }; return m[1] + ' ' + u[m[2]]; }],
    [/^(.+) per (month|year)$/, function (m, tr) { return (tr(m[1]) || m[1]) + ' par ' + (m[2] === 'month' ? 'mois' : 'an'); }],
    [/^Showing (\d+) of (\d+)$/, function (m) { return m[1] + ' sur ' + m[2]; }],
    [/^Printed (.+)$/, function (m) { return 'Imprimé le ' + dates(m[1]); }],
    [/^(.+) · printed (.+)$/, function (m, tr) { return (tr(m[1]) || m[1]) + ' · imprimé le ' + dates(m[2]); }],
    [/^Powered by NYANSATEK$/, function () { return 'Propulsé par NYANSATEK'; }],
    [/^(\d+) yrs?$/, function (m) { return m[1] + ' ans'; }],
    [/^([\d,.]+) in stock$/, function (m) { return m[1] + ' en stock'; }],
    [/^([\d,.]+) left — low$/, function (m) { return 'plus que ' + m[1] + ' — stock faible'; }],
    [/^(\d+) (transactions?|sales?|receipts?|bookings?|guests?|members?|visits?|patients?|tickets?|trips?|seats?|entries|entry|accounts?)$/, function (m) {
      var u = { transaction: 'transaction', transactions: 'transactions', sale: 'vente', sales: 'ventes', receipt: 'reçu', receipts: 'reçus', booking: 'réservation', bookings: 'réservations', guest: 'client', guests: 'clients', member: 'membre', members: 'membres', visit: 'visite', visits: 'visites', patient: 'patient', patients: 'patients', ticket: 'billet', tickets: 'billets', trip: 'voyage', trips: 'voyages', seat: 'place', seats: 'places', entry: 'écriture', entries: 'écritures', account: 'compte', accounts: 'comptes' };
      return m[1] + ' ' + u[m[2]]; }],
    [/^(\d+) · (Female|Male)$/, function (m) { return m[1] + ' ans · ' + (m[2] === 'Female' ? 'Femme' : 'Homme'); }],
    [/^(\d+) in consultation$/, function (m) { return m[1] + ' en consultation'; }],
    [/^(\d+) still booked for today$/, function (m) { return m[1] + ' encore attendu(s) aujourd\u2019hui'; }],
    [/^(\d+) visits? with a balance$/, function (m) { return m[1] + ' visite(s) avec un solde'; }],
    [/^(\d+) nights?$/, function (m) { return m[1] + ' nuit' + (m[1] > 1 ? 's' : ''); }],
    [/^(\d+) of (\d+) rooms$/, function (m) { return m[1] + ' chambres sur ' + m[2]; }],
    [/^until (.+)$/, function (m) { return 'jusqu\u2019au ' + dates(m[1]); }],
    [/^Arriving: (.+)$/, function (m) { return 'Arrivée : ' + m[1]; }],
    [/^Checked in at (\d{1,2}:\d{2})$/, function (m) { return 'Entré à ' + m[1]; }],
    [/^of (\d+) registered$/, function (m) { return 'sur ' + m[1] + ' inscrits'; }],
    [/^(.+) — (.+?)$/, function (m, tr) { var a = tr(m[1]); return a != null && /\d/.test(m[2]) ? a + ' — ' + m[2] : null; }],
    [/^(\d+) of (\d+) present$/, function (m) { return m[1] + ' présents sur ' + m[2]; }],
    [/^(\d+) contributions?$/, function (m) { return m[1] + ' don' + (m[1] > 1 ? 's' : ''); }],
    [/^(\d+) active pledges?$/, function (m) { return m[1] + ' promesse(s) en cours'; }],
    [/^(\d+) groups?$/, function (m) { return m[1] + ' groupe' + (m[1] > 1 ? 's' : ''); }],
    [/^(\d+)% of members$/, function (m) { return m[1] + ' % des membres'; }],
    [/^(\d+) of (\d+) seats sold$/, function (m) { return m[1] + ' places vendues sur ' + m[2]; }],
    [/^(\d+) already departed$/, function (m) { return m[1] + ' déjà parti(s)'; }],
    [/^(\d+) accounts?$/, function (m) { return m[1] + ' compte' + (m[1] > 1 ? 's' : ''); }],
    [/^Members of (.+)$/, function (m, tr) { return 'Membres de ' + (tr(m[1]) || m[1]); }],
    [/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (January|February|March|April|May|June|July|August|September|October|November|December) (\d{1,2}), (\d{4})$/, function (m) {
      var D = { Monday: 'lundi', Tuesday: 'mardi', Wednesday: 'mercredi', Thursday: 'jeudi', Friday: 'vendredi', Saturday: 'samedi', Sunday: 'dimanche' };
      var M = { January: 'janvier', February: 'février', March: 'mars', April: 'avril', May: 'mai', June: 'juin', July: 'juillet', August: 'août', September: 'septembre', October: 'octobre', November: 'novembre', December: 'décembre' };
      return D[m[1]] + ' ' + (m[3] === '1' ? '1er' : m[3]) + ' ' + M[m[2]] + ' ' + m[4]; }],
    [/^Expires in (\d+) days?$/, function (m) { return 'Expire dans ' + m[1] + ' jour' + (m[1] > 1 ? 's' : ''); }],
    [/^(.+) — (for .+)$/, function (m, tr) { var a = tr(m[2]); return a != null ? m[1] + ' — ' + a : null; }],
    [/^(.+?) — (Owner|Administrator|Superintendent|Dispenser|Manager|Front desk|Doctor|Cashier|Clerk|Station manager|Ticket clerk|Accountant|Financial secretary|Secretary|Scientist|Approver|Receptionist|Trainer)$/, function (m, tr) { return m[1] + ' — ' + (tr(m[2]) || m[2]); }],
    [/^([\d,.]+) (pieces?|tests?|bottles?|kits?|strips?|boxes?|packs?|tablets?|units?|vials?|results?)( left)?$/, function (m) {
      var u = { piece: 'pièce', pieces: 'pièces', test: 'test', tests: 'tests', bottle: 'flacon', bottles: 'flacons', kit: 'kit', kits: 'kits', strip: 'bandelette', strips: 'bandelettes', box: 'boîte', boxes: 'boîtes', pack: 'paquet', packs: 'paquets', tablet: 'comprimé', tablets: 'comprimés', unit: 'unité', units: 'unités', vial: 'flacon', vials: 'flacons', result: 'résultat', results: 'résultats' };
      return m[1] + ' ' + u[m[2]] + (m[3] ? (Number(String(m[1]).replace(/,/g, '')) > 1 ? ' restants' : ' restant') : ''); }],
    [/^expires (.+)$/, function (m) { return 'expire le ' + dates(m[1]); }],
    [/^normal (.+)$/, function (m) { return 'normale ' + m[1]; }],
    [/^Owes (.+)$/, function (m) { return 'Doit ' + m[1]; }],
    [/^patients owe (.+)$/, function (m) { return 'dû par les patients : ' + m[1]; }],
    [/^(.+) insurer$/, function (m) { return m[1] + ' assureur'; }],
    [/^Clinical notes: (.+)$/, function (m) { return 'Renseignements cliniques : ' + m[1]; }],
    [/^Take the payment first: (.+) is still owed$/, function (m) { return 'Encaissez d\u2019abord : il reste ' + m[1] + ' à payer'; }],
    [/^(\d+) requests? released today\. Released requests are under Requests and billing\.$/, function (m) { return m[1] + ' demande(s) remise(s) aujourd\u2019hui. Les demandes remises se trouvent sous Demandes et facturation.'; }],
    [/^Text the patient that the results are ready \((.+)\)$/, function (m) { return 'Prévenir le patient par SMS que les résultats sont prêts (' + m[1] + ')'; }],
    [/^Text (.+) that the results are ready$/, function (m) { return 'Prévenir ' + m[1] + ' par SMS que les résultats sont prêts'; }],
    [/^How to use (.+)$/, function (m, tr) { return 'Mode d\u2019emploi de ' + (tr(m[1]) || m[1]); }],
    [/^(\d+) characters? · (\d+) credits? each$/, function (m) { return m[1] + ' caractère(s) · ' + m[2] + ' crédit(s) chacun'; }],
    [/^(\d+) of (\d+) counted$/, function (m) { return m[1] + ' comptés sur ' + m[2]; }],
    [/^(\d+) short, (\d+) over\. The owner can see the details\.$/, function (m) { return m[1] + ' manquant(s), ' + m[2] + ' en trop. Le propriétaire voit les détails.'; }],
    [/^Finish the count of (\d+) medicines\? Stock will be set to what you counted\.$/, function (m) { return 'Terminer l\u2019inventaire de ' + m[1] + ' médicament(s) ? Le stock sera mis à ce que vous avez compté.'; }],
    [/^(\d+) of (\d+) samples did not arrive\? The centre will be asked to take them again\.$/, function (m) { return m[1] + ' échantillon(s) sur ' + m[2] + ' ne sont pas arrivés ? Le centre devra les prélever à nouveau.'; }],
    [/^(\d+) samples are on their way to the lab\. Print the list and put it in the box\.$/, function (m) { return m[1] + ' échantillon(s) en route vers le laboratoire. Imprimez la liste et mettez-la dans la boîte.'; }],
    [/^Did not arrive: (.+)$/, function (m) { return 'Non arrivé : ' + m[1]; }],
    [/^(.+) is not in this batch$/, function (m) { return m[1] + ' ne fait pas partie de cet envoi'; }],
    [/^Normal fare (.+)$/, function (m) { return 'Tarif normal ' + m[1]; }],
    [/^Fare from this station \((.+)\)$/, function (m) { return 'Tarif au départ de cette gare (' + m[1] + ')'; }],
    [/^Only trips from this station change\. Normal fare: (.+)$/, function (m) { return 'Seuls les voyages au départ de cette gare changent. Tarif normal : ' + m[1]; }],
    // "Amount (₦)", "Price (CFA)", "Commission (%)": translate the label, keep what's in brackets
    [/^(.+?) \(([^()]{1,12})\)$/, function (m, tr) { var x = tr(m[1]); return x != null ? x + ' (' + m[2] + ')' : null; }],
    // required fields: "Patient *"
    [/^(.+?) \*$/, function (m, tr) { var x = tr(m[1]); return x != null ? x + ' *' : null; }]
  ]);
})();
