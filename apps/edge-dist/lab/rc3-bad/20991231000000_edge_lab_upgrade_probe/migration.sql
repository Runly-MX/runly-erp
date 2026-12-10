-- F03-E LAB ONLY (never in a real build): additive probe migration that proves an upgrade applies new migrations.
CREATE TABLE "edge_lab_upgrade_probe" ("id" INTEGER PRIMARY KEY, "note" TEXT NOT NULL);
INSERT INTO "edge_lab_upgrade_probe" ("id", "note") VALUES (1, 'rc.2');
