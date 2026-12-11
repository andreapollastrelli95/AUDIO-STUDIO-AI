# Stato del progetto

## Versione locale Windows

AUDIO STUDIO AI converte materiali di studio in MP3 e li rende disponibili in una biblioteca personale. Il servizio locale usa Python, metadati JSON e una PWA in HTML, CSS e JavaScript. Per le nuove conversioni propone Giuseppe di Microsoft Neural con ritmo da audiolibro. Sono disponibili Diego, Orus di Gemini e Nicola di Kokoro, che può funzionare sul PC anche offline. FFmpeg prepara le tracce MP3.

Le 17 guide Word, le 16 mappe mentali e le 17 presentazioni sono disponibili nelle tre cartelle di importazione originali. Lo ZIP contiene copie byte per byte di questi 50 file. La cartella **RIPASSO GENERALE** raccoglie la guida, le mappe e le slide del Super Ripasso Master. Nella biblioteca sono pronti i 106 MP3 completi, con una versione integrale e una sintesi per ciascuno dei 53 documenti. Gli MP3 esistenti restano ascoltabili in attesa della scelta della nuova voce. Il lettore offre 1×, 1,25×, 1,5×, 1,75×, 2×, 2,25×, 2,5× e 3×.

L’indirizzo locale è http://127.0.0.1:38471/. Il [repository pubblico](https://github.com/andreapollastrelli95/AUDIO-STUDIO-AI) e [GitHub Pages](https://andreapollastrelli95.github.io/AUDIO-STUDIO-AI/) contengono codice e risorse dell’interfaccia. La biblioteca remota contiene i 106 MP3 dei 53 documenti in un bucket privato su Supabase. L’accesso avviene tramite un link personale e URL di riproduzione temporanei. In WebKit con profilo iPhone è stata verificata la riproduzione cloud con le richieste al PC locale bloccate.

**Impostazioni voce** offre cinque provini sullo stesso brano giuridico e mostra quante versioni pubblicate usano la voce preferita. **Aggiorna audio iPhone.cmd** sul PC rigenera i documenti già pubblicati usando la voce salvata online e pubblica il nuovo catalogo dopo il caricamento. **Assistente AI** usa una chiave Google personale per la chat e per leggere testi con Orus, Charon o Kore. La configurazione della chiave sul PC è indipendente da quella online.

Per i risultati verificati vedi TEST_REPORT.md. Per dipendenze e avvio vedi SETUP.md.
