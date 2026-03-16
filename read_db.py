import sqlite3
import sys

def read_db(db_path):
    print("=== READING DATABASE ===")
    try:
        conn = sqlite3.connect(db_path)
        cursor = conn.cursor()
        cursor.execute("SELECT name FROM sqlite_master WHERE type='table'")
        tables = cursor.fetchall()
        print(f"Tables found: {[t[0] for t in tables]}")
        
        for table in tables:
            t_name = table[0]
            print(f"\n--- Table: {t_name} ---")
            cursor.execute(f"PRAGMA table_info({t_name})")
            columns = cursor.fetchall()
            print("Columns:", [c[1] for c in columns])
            
            cursor.execute(f"SELECT * FROM {t_name} LIMIT 3")
            rows = cursor.fetchall()
            for r in rows:
                print(r)
    except Exception as e:
        print(f"Error reading DB: {e}")

read_db("model_portfolio.db")
