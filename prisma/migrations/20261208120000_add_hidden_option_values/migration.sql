-- CreateTable
CREATE TABLE "BundleHiddenValue" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "bundleId" TEXT NOT NULL,
    "itemId" TEXT,
    "optionName" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    CONSTRAINT "BundleHiddenValue_bundleId_fkey" FOREIGN KEY ("bundleId") REFERENCES "Bundle" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
