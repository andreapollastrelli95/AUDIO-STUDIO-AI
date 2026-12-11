# Collaudo

## Orus come voce predefinita

- Su Linux sono passati otto test con dati sintetici. Il test Edge per riproduzione, Range e offline è stato saltato. È stato verificato il passaggio a Orus anche con una preferenza Nicola già salvata, l’uso della configurazione Gemini online dal PC e la pubblicazione parziale dopo l’esaurimento della quota.
- In Chromium con profilo iPhone 13, un catalogo simulato con Cosimo e Orus ha abilitato solo la riproduzione in voce Orus. L’assistente ha richiesto la lettura della risposta con Orus. Con FFmpeg e Gemini simulato è stato verificato il riuso dei segmenti già generati dopo un errore di quota.
- La rigenerazione della biblioteca reale richiede i documenti originali sul PC Windows.

## Sincronizzazione iPhone e lettura Gemini

- Su Linux sono passati sei test con documenti sintetici, inclusi la scelta della voce salvata online, il controllo prima di pubblicare il catalogo e la risposta WAV. Il test di riproduzione, Range e offline usa Microsoft Edge su Windows ed è stato saltato.
- In Chromium con profilo iPhone 13 e servizi simulati sono stati verificati il conteggio per Nicola, il salvataggio della chiave, la domanda all’assistente e la generazione audio della risposta con Kore. La funzione cloud è stata collaudata anche con richieste simulate per autenticazione, cifratura della chiave, chat e formato WAV.
- La rigenerazione dei materiali privati richiede il PC Windows originale. La verifica con una chiave Gemini reale va eseguita nell’app con la chiave personale.

## Voci neurali

- Prima delle modifiche sono passati i quattro test locali già presenti. Dopo il cambio di motore sono stati verificati importazione, estrazione, generazione con Giuseppe e riproduzione in Edge, compreso il salvataggio offline.
- I provini sullo stesso testo giuridico durano da 51 a 60 secondi. I cinque provini a 96 kbps mono usano Giuseppe con ritmo narrativo, Diego, Orus, Nicola e Giuseppe con ritmo originale.
- La lista dinamica di Microsoft ha restituito Giuseppe e Diego come voci maschili italiane. Kokoro è stato eseguito in locale. Azure Speech prevede una quota neurale gratuita F0 e richiede una risorsa Azure. [Prezzi Azure Speech](https://azure.microsoft.com/en-us/pricing/details/speech/)
- Il test mirato di rigenerazione ha verificato il riuso della narrazione preparata e la conservazione di revisione, voce, riproduzione e posizione dopo un errore del sintetizzatore.
- La domanda sintetica nell’assistente locale ha ricevuto una risposta da Gemini. Il sito ha rifiutato la chiave fittizia e mostra come aggiungere la propria chiave. Le API cloud richiedono il codice della biblioteca.
- In WebKit con profilo iPhone 13 sono stati collaudati i controlli dell’assistente, le cinque anteprime e la riproduzione degli MP3 del Ripasso generale, con il PC escluso.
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
