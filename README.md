# 📈 CRYPTO API AUTOMATION 

## 📌 Project Overview

This project demonstrates an end-to-end data analytics workflow using the CoinMarketCap API. It automatically fetches live cryptocurrency market data, stores it in a structured format, performs data transformation using Pandas, and visualizes market trends with Seaborn and Matplotlib.

The project showcases API integration, automation, data preprocessing, and exploratory data analysis using Python.

---

## 🎯 Objectives

- Fetch real-time cryptocurrency data from the CoinMarketCap API.
- Automate the data extraction process.
- Append new market data to a dataset over time.
- Transform and analyze cryptocurrency price change data.
- Visualize price trends and percentage changes for different cryptocurrencies.

---

## 🚀 Workflow

```
CoinMarketCap API
        │
        ▼
Python Requests
        │
        ▼
JSON Response
        │
        ▼
Pandas DataFrame
        │
        ▼
Append Historical Data
        │
        ▼
Data Transformation
        │
        ▼
Data Visualization
```

---

## 🛠️ Tech Stack

- Python
- Pandas
- Requests
- JSON
- Seaborn
- Matplotlib
- Jupyter Notebook

---

## 📚 Libraries Used

```python
requests
pandas
json
datetime
time
matplotlib
seaborn
```

---

## ✨ Features

- Live cryptocurrency data extraction using the CoinMarketCap API.
- Automated API requests with scheduled execution.
- JSON data normalization using Pandas.
- Automatic timestamp generation for historical tracking.
- Data appending for time-series analysis.
- Data transformation and aggregation.
- Interactive visualizations for cryptocurrency performance.

---

## 📊 Project Steps

### 1. API Integration
- Connected to the CoinMarketCap REST API using the Requests library.
- Retrieved live cryptocurrency market data in JSON format.

### 2. Data Extraction
- Parsed the JSON response.
- Converted nested JSON into a structured Pandas DataFrame using `pd.json_normalize()`.

### 3. Data Automation
- Created an automated function to repeatedly fetch cryptocurrency data.
- Added timestamps to each API call for historical analysis.
- Appended new records to build a continuously growing dataset.

### 4. Data Transformation
- Grouped cryptocurrency data by coin name.
- Calculated average percentage changes across different time periods:
  - 1 Hour
  - 24 Hours
  - 7 Days
  - 30 Days
  - 60 Days
  - 90 Days
- Reshaped the dataset for visualization.

### 5. Data Visualization
Created visualizations including:

- Cryptocurrency percentage change comparison using Seaborn point plots.
- Bitcoin price trend over time using line charts.

---

## 📈 Analysis Performed

- Historical price tracking
- Percentage change analysis
- Time-series visualization
- Cryptocurrency performance comparison

---

## 📁 Project Structure

```
Automating-Crypto-Website-API-Pull/
│
├── Automate API Extraction + Appending Data + Transforming Data + Visualizing Data.ipynb
├── README.md
└── cryptocurrency_data.csv (generated)
```

---

## 🚀 How to Run

### Clone the repository

```bash
git clone https://github.com/anshraj6200/Automating-Crypto-Website-API-Pull.git
```

### Install dependencies

```bash
pip install pandas requests matplotlib seaborn
```

### Open the notebook

```bash
jupyter notebook
```

### Run all cells

The notebook will:

- Connect to the CoinMarketCap API.
- Fetch live cryptocurrency market data.
- Append new data with timestamps.
- Transform the dataset.
- Generate visualizations for analysis.

---

## 💡 Skills Demonstrated

- REST API Integration
- Python Automation
- Data Collection
- JSON Processing
- Pandas Data Manipulation
- Data Transformation
- Time-Series Analysis
- Data Visualization
- Exploratory Data Analysis (EDA)

---

## 🔮 Future Improvements

- Store data in a SQL database.
- Schedule automatic execution using Cron or Task Scheduler.
- Create an interactive dashboard using Power BI or Streamlit.
- Track additional cryptocurrency metrics such as market capitalization and trading volume.
- Build predictive models for cryptocurrency price forecasting.

---

## 👨‍💻 Author

**Ansh Raj**

- GitHub: https://github.com/anshraj6200
- 
⭐ If you found this project useful, consider giving it a Star!
