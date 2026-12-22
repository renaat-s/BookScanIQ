import { useState, useRef, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Camera, Upload, X, Send, Loader2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import ChatDialog from "@/components/ChatDialog";
import { N8nUploadResponse } from "@/types/document-capture";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useScanUsage } from "@/hooks/useScanUsage";

const DocumentCapture = () => {
  const { user, loading, subscription } = useAuth();
  const navigate = useNavigate();
  const usage = useScanUsage();
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [showChatDialog, setShowChatDialog] = useState(false);
  const [userName, setUserName] = useState("there");
  const [receiptData, setReceiptData] = useState<Record<string, unknown> | undefined>(undefined);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();

  // Redirect to login if not authenticated
  useEffect(() => {
    if (!loading && !user) {
      toast({
        title: "Authentication Required",
        description: "Please sign in to upload documents.",
        variant: "destructive",
      });
      navigate("/detect-invoices");
    }
  }, [user, loading, navigate, toast]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!user) {
    return null; // Redirecting
  }

  const handleFileSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      if (file.size > 10 * 1024 * 1024) {
        toast({
          title: "File too large",
          description: "Please select an image under 10MB",
          variant: "destructive",
        });
        return;
      }

      setFile(file);
      const reader = new FileReader();
      reader.onloadend = () => {
        setSelectedImage(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleClearImage = () => {
    setSelectedImage(null);
    setFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (cameraInputRef.current) cameraInputRef.current.value = "";
  };

  const handleUpload = async () => {
    if (!file) return;

    // Subscription gate.
    if (!subscription.loading && !subscription.subscribed && !subscription.isDeveloper) {
      toast({
        title: "Subscription required",
        description: "Choose a plan to upload invoices for AI processing.",
      });
      navigate("/pricing");
      return;
    }

    // Hard block at monthly cap.
    if (usage.atCap) {
      toast({
        title: "Monthly scan limit reached",
        description: `You've used all ${usage.cap} scans this month. Upgrade for more capacity.`,
        variant: "destructive",
      });
      navigate("/pricing");
      return;
    }

    // Soft warn near cap.
    if (usage.nearCap && usage.cap) {
      toast({
        title: "Approaching your monthly limit",
        description: `You've used ${usage.used} of ${usage.cap} scans this month.`,
      });
    }

    setIsUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("filename", file.name);
      formData.append("timestamp", new Date().toISOString());

      const { data, error } = await supabase.functions.invoke("upload-receipt", {
        body: formData,
      });

      if (error) {
        throw new Error(error.message || "Upload failed");
      }

      const result: N8nUploadResponse = data;
      
      // Validate response structure
      if (typeof result !== 'object' || result === null) {
        throw new Error("Invalid response format from server");
      }
      
      // Check if categorization failed
      if (result.categorizationFailed || result.needsMoreInfo) {
        // Store receipt data for chat dialog
        if (result.receiptData) {
          setReceiptData(result.receiptData as Record<string, unknown>);
        }
        setShowChatDialog(true);
        if (result.userName) {
          setUserName(result.userName);
        }
      } else if (result.success !== false) {
        toast({
          title: "Success!",
          description: result.message || "Your invoice has been uploaded and categorized successfully",
        });
        handleClearImage();
      } else {
        throw new Error(result.message || "Upload processing failed");
      }
    } catch (error) {
      console.error("Upload error:", error);
      toast({
        title: "Upload failed",
        description: error instanceof Error ? error.message : "There was an error uploading your invoice. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <>
      <Helmet>
        <title>Capture Invoice - BookScanIQ</title>
        <meta name="description" content="Capture and upload invoices and receipts with BookScanIQ's document capture tool" />
      </Helmet>

      <div className="min-h-screen flex flex-col">
        <Header />
        
        <main className="flex-1 container mx-auto px-4 py-12 sm:py-16">
          <div className="mx-auto max-w-2xl">
            <h1 className="text-3xl font-semibold sm:text-4xl">Capture an invoice or receipt</h1>
            <p className="mb-8 mt-2 text-muted-foreground">Upload an image or PDF from your device.</p>
            <Card>
              <CardContent className="space-y-6 pt-6">
                {!selectedImage ? (
                  <div className="space-y-4">
                    {/* File Upload - Desktop Optimized */}
                    <Button
                      variant="outline"
                      size="lg"
                      className="h-44 w-full border-2 border-dashed border-input"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <div className="flex flex-col items-center gap-2">
                        <Upload size={32} />
                        <span className="text-lg">Choose a file</span>
                      </div>
                    </Button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*,application/pdf,.pdf,.heic,.heif"
                      onChange={handleFileSelect}
                      className="hidden"
                    />

                    <p className="text-sm text-muted-foreground">
                      Supported formats: PDF, JPG, PNG, HEIC (max 10MB)
                    </p>

                    {/* Camera Capture - Coming Soon */}
                    <div className="relative">
                                            <Button
                        variant="ghost"
                        size="lg"
                        className="w-full"
                        disabled
                        aria-disabled="true"
                        title="Take Photo is coming soon"
                      >
                        <span className="flex items-center gap-2">
                          <Camera size={20} />
                          Take a photo (coming soon)
                        </span>
                      </Button>
                    </div>
                    <input
                      ref={cameraInputRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={handleFileSelect}
                      className="hidden"
                    />

                  </div>
                ) : (
                  <div className="space-y-4">
                    {/* Image Preview */}
                    <div className="relative bg-muted rounded-lg overflow-hidden">
                      {file?.type === "application/pdf" ? (
                        <object
                          data={selectedImage ?? undefined}
                          type="application/pdf"
                          className="w-full h-96"
                          aria-label="PDF preview"
                        >
                          <div className="flex flex-col items-center justify-center h-96 gap-2 p-6 text-center">
                            <Upload size={32} className="text-muted-foreground" />
                            <p className="text-sm text-muted-foreground">PDF ready to upload</p>
                            <p className="text-xs text-muted-foreground">{file?.name}</p>
                          </div>
                        </object>
                      ) : (
                        <img
                          src={selectedImage}
                          alt="Invoice preview"
                          className="w-full h-auto max-h-96 object-contain"
                        />
                      )}
                      <Button
                        variant="destructive"
                        size="icon"
                        aria-label="Remove file"
                        className="absolute top-2 right-2"
                        onClick={handleClearImage}
                      >
                        <X size={20} />
                      </Button>
                    </div>

                    {/* Upload Actions */}
                    <div className="flex gap-3">
                      <Button
                        variant="outline"
                        className="flex-1"
                        onClick={handleClearImage}
                        disabled={isUploading}
                      >
                        <X className="mr-2" size={18} />
                        Cancel
                      </Button>
                      <Button
                        variant="hero"
                        className="flex-1"
                        onClick={handleUpload}
                        disabled={isUploading}
                      >
                        <Send className="mr-2" size={18} />
                        {isUploading ? "Uploading..." : "Upload"}
                      </Button>
                    </div>

                    <p className="text-sm text-muted-foreground">
                      File: {file?.name}
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Tips Card */}
            <Card className="mt-6">
              <CardHeader>
                <CardTitle className="text-lg">Tips for best results</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="list-disc space-y-2 pl-5 text-sm text-muted-foreground">
                  <li>Ensure the entire invoice is visible and in focus</li>
                  <li>Use good lighting to avoid shadows</li>
                  <li>Keep the camera parallel to the document</li>
                  <li>Make sure all text is readable</li>
                </ul>
              </CardContent>
            </Card>
          </div>
        </main>

        <Footer />

        <ChatDialog
          open={showChatDialog}
          onOpenChange={setShowChatDialog}
          userName={userName}
          receiptData={receiptData}
          onCategorize={(category) => {
            toast({
              title: "Categorized!",
              description: `Receipt categorized as: ${category}`,
            });
            handleClearImage();
            setReceiptData(undefined);
            setShowChatDialog(false);
          }}
        />
      </div>
    </>
  );
};

export default DocumentCapture;
