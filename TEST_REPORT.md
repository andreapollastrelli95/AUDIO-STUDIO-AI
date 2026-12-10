# Collaudo

## Voci neurali

- Prima delle modifiche sono passati i quattro test locali già presenti. Dopo il cambio di motore sono stati verificati importazione, estrazione, generazione con Giuseppe e riproduzione in Edge, compreso il salvataggio offline.
- I provini sullo stesso testo giuridico durano da 51 a 60 secondi. I cinque provini a 96 kbps mono usano Giuseppe con ritmo narrativo, Diego, Orus, Nicola e Giuseppe con ritmo originale.
- I 106 file completi precedenti sono conservati. La sostituzione è in attesa della scelta della voce dopo l’ascolto dei provini.

## GitHub Pages e iPhone

- Il sito GitHub Pages è raggiungibile in HTTPS. Il repository pubblico contiene uno snapshot del codice con indirizzo GitHub noreply. La cronologia precedente è conservata nel repository locale.
- Il catalogo non autenticato restituisce HTTP 401. I file sono in un bucket privato. Il caricamento ha completato 106 MP3 per 585.633.348 byte.
- Gli URL firmati di tutti i 106 MP3 restituiscono HTTP 206 e il tipo audio/mpeg. Il catalogo contiene 53 documenti e include i tre del Ripasso generale.
- In WebKit con profilo iPhone il link personale ha aperto il catalogo completo. Sono stati verificati riproduzione di integrale, sintesi e capitolo, selezione di 3× e avvio senza richieste al PC locale.
- In Chromium un capitolo salvato è stato riprodotto dopo la ricarica offline. WebKit per Windows ha restituito un errore interno durante la prova di ricarica in assenza di internet. Il collaudo cloud in WebKit è riuscito.
- Sono passati i quattro test locali con documenti sintetici.

## Ripasso generale

- I tre file copiati per il ripasso corrispondono agli originali tramite SHA-256.
- In Edge la scheda **RIPASSO GENERALE** mostra i tre documenti dedicati. I conteggi nelle altre schede sono 17 guide, 16 mappe e 17 presentazioni.
- I sei MP3 completi sono riproducibili in voce Cosimo. I due pulsanti avviano la riproduzione direttamente e tutte e tre le sintesi hanno una durata minore dell’integrale.
- Il test di importazione controlla il raggruppamento dei tre formati e il mantenimento delle versioni audio in caso di reimportazione.

## Integrali e sintesi con voce maschile

- L’app ha restituito 50 versioni integrali e 50 sintesi con la voce Cosimo. I 100 MP3 completi rispondono con il tipo audio/mpeg e supportano la lettura parziale. Sono presenti anche 1.188 tracce individuali.
- Tutte le sintesi hanno una durata minore della rispettiva lettura integrale. L’OCR ha estratto testo da 104 pagine delle mappe e ha identificato i rami in ciascuna.
- In Edge, con la biblioteca reale, sono stati verificati i tre filtri, l’avvio diretto di entrambi gli MP3 e la velocità 3×. È stato controllato anche il layout mobile.
- I test sintetici coprono sicurezza e deduplicazione, formato e OCR, importazione con generazione automatica delle due versioni, tutte le velocità richieste e riproduzione offline.

## Prima versione locale

- L’archivio contiene 50 documenti. Ogni voce è stata riletta dallo ZIP e confrontata con il relativo originale tramite SHA-256.
- L’API dell’app ha confermato 17 guide Word, 16 PDF e 17 presentazioni PowerPoint importati.
- Il caricamento dello ZIP finale nell’app ha riconosciuto i 50 documenti già presenti senza errori o duplicati.
- Sono passati i 3 test automatici per sicurezza e deduplicazione, estrazione e OCR, generazione MP3 e riproduzione offline in Edge con viewport mobile.
- Piper e FFmpeg hanno generato due MP3 di prova. Paola dura circa 17 secondi e Riccardo circa 18 secondi.
- La suite locale usa documenti sintetici e un archivio temporaneo dentro .runtime. Include upload, controllo degli accessi, deduplicazione, OCR, riproduzione, richieste Range e ascolto offline.
- Per eseguirla installa anche playwright==1.57.0 nell’ambiente e usa `.runtime/venv/Scripts/python.exe -m unittest discover -s tests -v`. Il test del lettore usa Microsoft Edge.
- La pubblicazione, l’accesso remoto, la sincronizzazione e i controlli a schermo bloccato su iPhone richiedono un ambiente online e un dispositivo.
