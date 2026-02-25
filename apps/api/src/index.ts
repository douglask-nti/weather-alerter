import "dotenv/config";
import cors from "cors";
import express from "express";
import { getTruckLocations } from "./geotabClient.js";

const app = express();
const port = Number(process.env.PORT ?? 4000);

app.use(cors({ origin: process.env.CORS_ORIGIN ?? "http://localhost:5173" }));
app.use(express.json());

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.get("/api/geotab/trucks", async (_req, res) => {
  try {
    const trucks = await getTruckLocations();
    return res.json(trucks);
  } catch (error) {
    return res.status(502).json({
      message: "Failed to load trucks from Geotab",
      error: error instanceof Error ? error.message : String(error)
    });
  }
});

app.listen(port, () => {
  console.log(`API running at http://localhost:${port}`);
});
