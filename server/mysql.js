import mysql from "mysql2/promise";
import { readFileSync } from "node:fs";

export function databaseOptions() {
  if (!process.env.MYSQL_USER)
    throw new Error("Configure MYSQL_USER in .env or the hosting environment.");
  return {
    host: process.env.MYSQL_HOST || "127.0.0.1",
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER,
    password: process.env.MYSQL_PASSWORD || "",
    database: process.env.MYSQL_DATABASE || "hajj_atlas",
    charset: "utf8mb4",
    dateStrings: true,
    decimalNumbers: true,
    ssl: process.env.MYSQL_SSL_CA
      ? {
          ca: readFileSync(process.env.MYSQL_SSL_CA, "utf8"),
          rejectUnauthorized: true,
        }
      : process.env.MYSQL_SSL === "true"
        ? { rejectUnauthorized: true }
        : undefined,
  };
}
export function createDatabasePool() {
  return mysql.createPool({
    ...databaseOptions(),
    connectionLimit: 10,
    queueLimit: 100,
  });
}
