-- F03-E LAB ONLY: a migration that fails halfway, to prove a failed upgrade blocks commerce instead of serving it.
CREATE TABLE "edge_lab_half_applied" ("id" INTEGER PRIMARY KEY);
SELECT 1 / 0;
