# Stato del progetto

## Versione locale Windows

AUDIO STUDIO AI converte materiali di studio in MP3 e li rende disponibili in una biblioteca personale. Il servizio locale usa Python, metadati JSON e una PWA in HTML, CSS e JavaScript. Gemini genera le letture con Orus in italiano. FFmpeg prepara le tracce MP3.

Le 17 guide Word, le 16 mappe mentali e le 17 presentazioni sono disponibili nelle tre cartelle di importazione originali. Lo ZIP contiene copie byte per byte di questi 50 file. La cartella **RIPASSO GENERALE** raccoglie la guida, le mappe e le slide del Super Ripasso Master. La biblioteca contiene 106 versioni da migrare, con un integrale e una sintesi per ciascuno dei 53 documenti. Il lettore abilita la riproduzione quando la versione in voce Orus è pronta. Il lettore offre 1×, 1,25×, 1,5×, 1,75×, 2×, 2,25×, 2,5× e 3×.

L’indirizzo locale è http://127.0.0.1:38471/. Il [repository pubblico](https://github.com/andreapollastrelli95/AUDIO-STUDIO-AI) e [GitHub Pages](https://andreapollastrelli95.github.io/AUDIO-STUDIO-AI/) contengono codice e risorse dell’interfaccia. La biblioteca remota contiene i 106 MP3 dei 53 documenti in un bucket privato su Supabase. L’accesso avviene tramite un link personale e URL di riproduzione temporanei. In WebKit con profilo iPhone è stata verificata la riproduzione cloud con le richieste al PC locale bloccate.

**Impostazioni voce** mostra quante versioni sono disponibili con Orus. **Aggiorna audio iPhone.cmd** rigenera i documenti pubblicati e aggiorna il catalogo man mano che gli MP3 sono pronti. Il PC può sintetizzare con la chiave Gemini salvata sul sito tramite la biblioteca privata. **Assistente AI** usa Gemini per la chat e per leggere testi con Orus.

Per i risultati verificati vedi TEST_REPORT.md. Per dipendenze e avvio vedi SETUP.md.
