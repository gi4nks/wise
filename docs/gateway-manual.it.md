# Manuale del gateway Wise

Questa guida spiega come custodire le chiavi provider in Wise, creare route e autorizzare le applicazioni. I comandi agiscono sull'host corrente; `--target aristotele` li esegue su Aristotele via SSH. I due host mantengono Portachiavi e configurazioni separati: le chiavi non vengono copiate o sincronizzate.

## 1. Prerequisiti

- Wise gateway installato sull'host che deve custodire le chiavi.
- Una sessione utente macOS attiva e il Portachiavi login sbloccato quando si configura o si usa una chiave.
- Connettività dall'host Wise all'endpoint AI scelto.

Per Aristotele, i comandi amministrativi possono essere lanciati dal Mac:

```sh
wise --target aristotele target
wise --target aristotele route list
```

Il comando che acquisisce una chiave richiede un terminale interattivo: l'input non viene mostrato sullo schermo. Non passare mai il segreto come argomento, variabile d'ambiente o testo di un comando.

## 2. Salvare una chiave provider

Per OpenRouter sul Mac:

```sh
wise key set openrouter
```

Wise chiede `Provider API key (input hidden):`. Incolla la chiave e premi Invio. Per usare un account nominato invece dell'account predefinito:

```sh
wise key set openrouter personale
```

Per salvare la chiave nel Portachiavi di Aristotele, senza copiarla nel Portachiavi del Mac:

```sh
wise --target aristotele key set openrouter
```

L'input nascosto viene inoltrato alla sessione SSH interattiva. Prima sblocca il Portachiavi login di Aristotele nella sua sessione grafica. Se compare `User interaction is not allowed`, apri la sessione macOS su Aristotele, sblocca il Portachiavi e ripeti il comando. Non inserire chiavi reali finché questa operazione non termina con `Saved ... in the host credential store.`

Per sostituire una chiave, ripeti `key set` con lo stesso provider e account. Per rimuoverla:

```sh
wise key remove openrouter
wise --target aristotele key remove openrouter
```

La CLI non visualizza né recupera il valore salvato. `wise key status` mostra lo stato delle credenziali referenziate dalle route già configurate:

```sh
wise key status
wise --target aristotele key status
```

## 3. Creare una route

Una route associa un ID usato dalle app a provider, modello upstream, API base e account nel Portachiavi. Il modello upstream e l'URL sono metadati di configurazione, non segreti.

### OpenRouter

```sh
wise route set scrittura-openrouter openrouter anthropic/claude-3.5-sonnet https://openrouter.ai/api/v1
wise route list
wise key status
```

Sostituisci il modello con l'ID effettivamente disponibile nel tuo account OpenRouter. Per un account nominato, aggiungi `personale` come ultimo argomento: deve corrispondere all'account usato in `wise key set`.

Per configurare la stessa route sul gateway di Aristotele, esegui i comandi con `wise --target aristotele` davanti:

```sh
wise --target aristotele route set scrittura-openrouter openrouter anthropic/claude-3.5-sonnet https://openrouter.ai/api/v1
wise --target aristotele route list
wise --target aristotele key status
```

### oMLX su Parmenide

L'host Wise deve poter raggiungere Parmenide sulla rete. Configura `baseURL` con l'indirizzo raggiungibile da quell'host, non necessariamente `127.0.0.1`:

```sh
wise --target aristotele route set mlx-qwen omlx Qwen3.5-9B-MLX-4bit http://parmenide:8000/v1
```

Se oMLX richiede autenticazione, salva la chiave API nel Portachiavi dello stesso host Wise e passa lo stesso account:

```sh
wise --target aristotele key set omlx
wise --target aristotele route set mlx-qwen omlx Qwen3.5-9B-MLX-4bit http://parmenide:8000/v1
```

Se l'autenticazione oMLX è disattivata, Wise omette l'header `Authorization` quando non trova una credenziale per la route. In tal caso `key status` può indicare `missing`; è atteso per un endpoint senza auth.

Rimuovi una route quando non serve più:

```sh
wise route remove scrittura-openrouter
wise --target aristotele route remove mlx-qwen
```

## 4. Avviare il gateway

Per una prova nel terminale, il gateway si lega a loopback (`127.0.0.1:3917`):

```sh
wise gateway start
curl http://127.0.0.1:3917/v1/healthz
```

Per mantenerlo avviato su macOS come servizio dell'utente corrente:

```sh
wise service install
```

Su Aristotele:

```sh
wise --target aristotele service install
```

Il servizio viene eseguito nella sessione grafica dell'utente, condizione necessaria per l'accesso al Portachiavi. Il binding predefinito resta su loopback. Per rimuoverlo:

```sh
wise service uninstall
wise --target aristotele service uninstall
```

Un'applicazione in un container remoto non può raggiungere il loopback dell'host. Solo dopo aver predisposto una rete privata, firewall e TLS/reverse proxy, si può chiedere al servizio di ascoltare su un'interfaccia privata:

```sh
wise --target aristotele service install --host 0.0.0.0 --port 3917
```

`0.0.0.0` ascolta su tutte le interfacce: usalo solo se l'accesso è limitato dalla rete privata e da un firewall. Non pubblicare direttamente la porta su Internet. Il gateway richiede token app per `/v1/models` e `/v1/chat/completions`; solo `/v1/healthz` è pubblico.

## 5. Creare un token per un'app

Autorizza l'app soltanto alle route che le servono:

```sh
wise app-token create homo scrittura-openrouter mlx-qwen
```

Per creare il token su Aristotele:

```sh
wise --target aristotele app-token create homo scrittura-openrouter mlx-qwen
```

Il valore viene mostrato una sola volta. Salvalo nel secret manager server-side dell'app come `WISE_APP_TOKEN`; configura anche `WISE_GATEWAY_URL`, ad esempio `https://wise.intra.example/v1`. Non inserirlo nel browser, nel repository, nel database dell'app o nei log. Il token Wise autorizza l'accesso al gateway e non è una chiave OpenRouter/MLX.

Revoca un token compromesso o non più necessario:

```sh
wise app-token revoke homo
wise --target aristotele app-token revoke homo
```

La revoca invalida subito il token. Per ruotarlo, revoca quello esistente e poi esegui nuovamente `app-token create`.

## 6. Collegare un'applicazione

Installa una versione di `@gi4nks/wise` che esporta `@gi4nks/wise/gateway`. Nel codice server-side:

```ts
import { createWiseGatewayModel } from '@gi4nks/wise/gateway';

const model = createWiseGatewayModel('scrittura-openrouter', {
  baseURL: process.env.WISE_GATEWAY_URL!,
  token: process.env.WISE_APP_TOKEN!,
});
```

Usa il modello con le normali funzioni AI SDK, per esempio `generateText` o `streamText`. L'ID passato a `createWiseGatewayModel` è l'ID route Wise, non l'ID del modello upstream. Il browser non deve ricevere il token.

## 7. Verifica end-to-end

1. Verifica che il gateway sia attivo:

   ```sh
   curl https://wise.intra.example/v1/healthz
   ```

2. Verifica dal server dell'app che l'autenticazione e la route siano configurate. Non usare `-v`, che può stampare gli header:

   ```sh
   curl -sS https://wise.intra.example/v1/models \
     -H "Authorization: Bearer $WISE_APP_TOKEN"
   ```

   La risposta deve contenere soltanto gli ID route concessi a quell'app.

3. Esegui una generazione dall'app e controlla che la risposta arrivi dal modello atteso.
4. Controlla i log del LaunchAgent se il processo non parte:

   ```sh
   tail -n 100 ~/Library/Logs/wise-gateway-error.log
   ```

Non mettere chiavi o token direttamente nella riga di comando. Non registrare prompt, risposte o header `Authorization` nei log dell'app o del proxy.

## Dove sono conservati i dati

- Le chiavi provider risiedono nel Portachiavi macOS dell'host e non sono mostrate dalla CLI.
- Le route e gli hash dei token app si trovano in `~/.config/wise/gateway.json`, con permessi restrittivi. I token in chiaro vengono mostrati soltanto al momento della creazione.
- Mac e Aristotele hanno vault distinti. `--target aristotele` inoltra i comandi via SSH e non sincronizza alcuna chiave.

## Limiti correnti

Il gateway gestisce chat-completions compatibili con OpenAI e streaming. Anthropic nativo, Gemini nativo, embeddings e image generation richiedono adattatori dedicati. Per MLX-Serve verifica la raggiungibilità e il nome modello dall'host che esegue Wise. Prima di rimuovere chiavi provider da un'app, completa e verifica la sua migrazione seguendo [`gateway-migration.md`](gateway-migration.md).
