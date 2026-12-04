-- CreateEnum
CREATE TYPE "UnreadDocumentReason" AS ENUM ('not_a_pdf', 'unreadable_pdf');

-- CreateTable
CREATE TABLE "unread_documents" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" "UnreadDocumentReason" NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "requested_by_id" TEXT NOT NULL,

    CONSTRAINT "unread_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "unread_documents_requested_by_id_idx" ON "unread_documents"("requested_by_id");

-- AddForeignKey
ALTER TABLE "unread_documents" ADD CONSTRAINT "unread_documents_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

