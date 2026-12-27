# AWS Friendly Counsellor · Cloud Cost Data Engineering & FinOps

Open [Cost reconciliation](https://ricscar2570.github.io/AWSFriendlyCounsellor/app/#/costs) and choose **Try synthetic data**. The expected USD actuals are 15 in charges, −0.10 in credits and 14.90 net. One S3 spike appears on 8 February. The leap-year month projection is 54.0125. EUR and estimated USD remain separate.

## From billing files to an auditable report

1. Serve locally with `python -m http.server 5173` and open http://localhost:5173/app/#/costs. Choose a CUR CSV, NDJSON or gzip stream. For small JSON arrays use string amounts to avoid floating-point conversion. Include date, service, amount and currency. Missing service maps to Unspecified service. Estimated defaults to false. Standard CUR aliases include lineItem/UsageStartDate, product/ProductName, lineItem/UnblendedCost and lineItem/CurrencyCode. Unblended cost takes precedence over net unblended cost. Use consistent cost bases across files.
2. **Reconcile locally** aggregates by calendar date, service, currency, estimated flag and sign. Invalid rows block the report. Decimal amounts support 18 integer and 12 fractional digits. No FX conversion. The projection extrapolates the latest month only for uninterrupted actuals from day one. A spike exceeds twice the positive mean of the prior seven consecutive service days. These rules assume full-day inputs.
3. **Export report** for all groups or **Export batch** for up to 10,000 aggregates. The [companion API and local SQLite ledger](https://github.com/ricscar2570/aws-friendly-counsellor) consume awsfc.cost.v1. Local and Cognito modes allow explicit submission to the configured endpoint to compare reports. Standalone never requires cloud credentials. The existing project snapshot workflow retains its own limits. Treat all exports as confidential.

## Evidence

Run `node app/tests/finops-smoke.mjs` for parity against the backend fixtures, or `node app/tests/benchmark-costs.mjs` on Node 24 for the [synthetic benchmark](app/tests/benchmark-result.json). A single local run processed 10,000,000 rows (252,000,029 bytes) into 400 aggregates in 41.99 seconds with zero rejects. Independently asserted net totals were EUR 287,000 and USD 573,000. Timing covers parsing and aggregation, excluding input generation, network, SQLite and cloud deployment. Memory grows with distinct groups. This low-cardinality workload is not a production throughput guarantee.

## High-cardinality reconciliation

Run `node app/tests/high-cardinality.mjs 10000` on Node 24 with at least 400 MB of temporary disk and adequate memory. Use 100 or 1000 for smaller runs. Only synthetic data is generated. The input file is removed after the run. CI runs the small case and checks the full export of 100,000 distinct service labels in Chromium.

The full workload streams **10,000,000 CSV rows** (353,000,039 bytes) into **1,000,000 signed aggregates**. It covers 10,000 synthetic service labels, 25 February dates in a leap year, two currencies and two signs, with 10 repeats per key. One fifth of labels represent estimates. The independent cents calculation checks key uniqueness, every amount, all service totals, charges, credits, projections and 200 injected spikes. Cross-runtime SHA-256 fingerprints of complete canonical reports are shared with the [Python API benchmark](https://github.com/ricscar2570/aws-friendly-counsellor/pull/36).

| Input rows | Signed aggregates | Parse (s) | Analyze (s) | Total (s) | Peak RSS (MiB) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 100,000 | 10,000 | 0.517 | 0.028 | 0.545 | 68.4 |
| 1,000,000 | 100,000 | 7.937 | 0.359 | 8.296 | 225.7 |
| 10,000,000 | 1,000,000 | 48.588 | 1.703 | 50.291 | 591.9 |
| 10,000,000 | 1,000,000 | 46.403 | 1.812 | 48.214 | 603.9 |
| 10,000,000 | 1,000,000 | 45.526 | 1.744 | 47.270 | 594.8 |

The median of three full runs was **48.214 seconds** (207,407 rows/s). The [measurement log](app/tests/scale-results.json) includes a single run on the previous implementation (60.763 seconds), the scale runs and a repeat of the legacy benchmark. All full runs produced identical reports and zero rejects. Timings cover stream reads, aggregation, sorting and report calculation. They exclude CSV generation, assertions, hashing, network and database work. Peak RSS covers the entire Node process, including generation and checks. Runs used a shared Linux host with other test activity. Timing differences are indicative and are not an SLA.

Memory grows with distinct keys. The full run is a Node stress test. Avoid large imports on memory-constrained phones. Above 10,000 aggregates the browser only exports the report. Split inputs into disjoint batches for the API. Legacy project snapshots retain their existing net amounts and limits.

## Historical application notes

---

## **🔹 Funzionalità Principali**
✅ **Analisi AI del Settore Aziendale**: Identifica il settore della tua azienda in base alla descrizione.  
✅ **Raccomandazione dei Servizi AWS**: Suggerisce i migliori servizi AWS per le tue esigenze.  
✅ **Simulazione Costi AWS**: Stima il costo mensile dei servizi AWS selezionati.  
✅ **Grafici Interattivi** 📊: Visualizza i costi e le ottimizzazioni con grafici chiari e intuitivi.  
✅ **Gamification & Badge** 🏆: Ottieni badge in base alle ottimizzazioni effettuate.  
✅ **Demo Interattiva** 🎮: Prova la piattaforma senza registrarti!  
✅ **Dark Mode 🌙**: Interfaccia moderna con modalità chiara e scura.  
✅ **GDPR Compliance** 🔐: Accesso e cancellazione dati utente, crittografia avanzata.  

---

## **🔧 Tecnologie Utilizzate**
| **Componente** | **Tecnologia** |
|---------------|---------------|
| **Frontend** | React, Material UI, Tailwind CSS |
| **Backend** | AWS Lambda, DynamoDB, API Gateway |
| **Machine Learning** | XGBoost, Scikit-learn, Pandas |
| **Database** | AWS DynamoDB (criptato con AWS KMS) |
| **Sicurezza** | Token JWT, AWS Security Hub |
| **Hosting** | AWS S3, CloudFront |

---

## **🚀 Architettura del Progetto**
```
AWS-Friendly-Counsellor/
│── backend/
│   ├── lambda_function.py               # Funzione AWS Lambda principale
│   ├── lambda_demo_function.py          # Endpoint API per demo interattiva
│   ├── models/
│   │   ├── sector_classification_model.pkl  # ML: Classificazione Settore
│   │   ├── cost_prediction_model.pkl       # ML: Predizione Costi AWS
│   │   ├── service_recommendation_model.pkl # ML: Suggerimento Servizi AWS
│
│── frontend/
│   ├── src/
│   │   ├── components/
│   │   │   ├── ResultsSection.js        # Visualizzazione risultati
│   │   │   ├── ThemeToggle.js           # Dark Mode
│   │   ├── pages/
│   │   │   ├── LandingPage.js           # Landing Page Promozionale
│   │   │   ├── Demo.js                  # Demo Interattiva
│   │   ├── styles/
│   │   │   ├── App.css                  # Stili principali
│   ├── public/
│   │   ├── index.html                    # Punto di ingresso React
│
│── api_gateway/
│   ├── api_config.json                   # Configurazione AWS API Gateway
│
│── docs/
│   ├── README.md                          # Documentazione
│   ├── User_Guide.md                      # Guida utente
│
│── test/
│   ├── test_lambda.py                     # Test unitari AWS Lambda
│   ├── test_api.py                        # Test API Gateway


---

## **📌 Come Funziona**
1️⃣ **Inserisci i dati aziendali**: Descrizione, esigenze e traffico stimato.  
2️⃣ **Ottieni raccomandazioni AWS**: L’AI suggerisce i servizi più adatti.  
3️⃣ **Simula il costo AWS**: Confronta le opzioni di pricing.  
4️⃣ **Guadagna Badge!** 🏆: Ottieni premi per ottimizzazioni avanzate.  
5️⃣ **Scarica il report PDF** 📄: Condividi le raccomandazioni con il tuo team.  

---

## **📥 Installazione**
### **1️⃣ Clonare il repository**
```bash
git clone https://github.com/tuo-utente/AWS-Friendly-Counsellor.git
cd AWS-Friendly-Counsellor

2️⃣ Installare le dipendenze

cd frontend
npm install

3️⃣ Avviare il Frontend

npm start

L'app sarà disponibile su: http://localhost:3000
🔗 API Endpoints
Metodo	Endpoint	Descrizione
POST	/api/get-recommendations	Raccomanda servizi AWS per un’azienda
GET	/api/demo-recommendations	Restituisce dati demo predefiniti
POST	/api/simulate-cost	Simula il costo AWS per un’azienda
GET	/api/get-user-data	Ottieni i dati dell'utente (GDPR)
DELETE	/api/delete-user-data	Cancella i dati utente su richiesta
📊 Grafici e Report

L’app utilizza Plotly.js per generare grafici interattivi e analizzare:

    Distribuzione dei Costi AWS 📊
    Confronto tra Servizi Raccomandati
    Risparmio Potenziale sui Costi AWS

🛡 Sicurezza & GDPR

🔒 Dati Protetti: AWS KMS per crittografia su DynamoDB.
🔑 Accesso ai Dati: Gli utenti possono scaricare e cancellare i propri dati.
🛠 Audit AWS Security Hub: Nessuna vulnerabilità critica rilevata.
📢 Monetizzazione e Business Model

📌 Opzioni di Pricing:
✅ Freemium: Versione base gratuita con funzioni avanzate a pagamento.
✅ Abbonamento SaaS: Piani da $9.99/mese per startup e aziende.
✅ Licenza Enterprise: Versione personalizzata per aziende su richiesta.
🌟 Prossimi Passi

🔹 Lanciare l’API su AWS: Distribuire il backend su Lambda e API Gateway.
🔹 Ottimizzare il SEO della landing page: Per migliorare il traffico organico.
🔹 Avviare campagne marketing: AWS Marketplace, LinkedIn, Google Ads.
🔹 Ottenere primi clienti/tester: Far provare il prodotto a startup e PMI.
📬 Contatti

📧 Email: support@aws-friendly-counsellor.com
🔗 Sito Web: aws-friendly-counsellor.com
📌 LinkedIn: AWS Friendly Counsellor
