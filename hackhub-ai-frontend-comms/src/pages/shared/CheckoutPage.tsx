import React, { useState } from "react";
import { CreditCard, CheckCircle2, ShieldCheck, ArrowRight, Zap, RefreshCw, Key, Lock } from "lucide-react";
import { Card, CardTitle, CardDescription } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Badge } from "@/components/ui/Badge";
import { RazorpayCheckoutButton } from "@/components/payment/RazorpayCheckoutButton";
import { useAuth } from "@/hooks/useAuth";

export function CheckoutPage() {
  const { user } = useAuth();
  const [amount, setAmount] = useState<number>(500);
  const [currency] = useState<string>("INR");
  const [customerName, setCustomerName] = useState<string>(user?.name || "Test Innovator");
  const [customerEmail, setCustomerEmail] = useState<string>(user?.email || "innovator@hackhub.ai");
  const [description, setDescription] = useState<string>("HackHub AI Platform Access");
  const [lastResult, setLastResult] = useState<any>(null);

  const presets = [100, 250, 500, 1000, 2500];

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 space-y-8 animate-fade-in">
      {/* Header */}
      <div className="text-center space-y-2">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-400 text-xs font-semibold tracking-wide border border-emerald-500/20">
          <ShieldCheck className="w-3.5 h-3.5" />
          Razorpay Standard Web Checkout
        </div>
        <h1 className="text-3xl font-extrabold text-[--color-text] tracking-tight">
          Secure Payment Portal
        </h1>
        <p className="text-[--color-muted] max-w-lg mx-auto text-sm">
          Complete payments for hackathons, premium features, and platform services using Razorpay's standard checkout with cryptographic signature verification.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
        {/* Checkout Form */}
        <div className="md:col-span-7 space-y-6">
          <Card className="p-6 border border-[--color-border] bg-[--color-surface] shadow-xl rounded-2xl space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-[--color-border]">
              <CardTitle className="text-lg font-bold flex items-center gap-2">
                <CreditCard className="w-5 h-5 text-[--color-primary]" />
                Payment Details
              </CardTitle>
              <Badge tone="success" className="text-xs">
                Test Mode Active
              </Badge>
            </div>

            {/* Amount Presets */}
            <div className="space-y-2">
              <Label className="text-xs font-medium text-[--color-muted]">Quick Amount Select (₹)</Label>
              <div className="flex flex-wrap gap-2">
                {presets.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setAmount(p)}
                    className={`px-3 py-1.5 rounded-lg text-sm font-semibold transition-all ${
                      amount === p
                        ? "bg-[--color-primary] text-white shadow-md shadow-[--color-primary]/25 scale-105"
                        : "bg-[--color-surface-hover] text-[--color-text] hover:bg-[--color-surface-hover]/80 border border-[--color-border]"
                    }`}
                  >
                    ₹{p}
                  </button>
                ))}
              </div>
            </div>

            {/* Custom Amount */}
            <div className="space-y-1.5">
              <Label htmlFor="amount" className="text-xs font-medium text-[--color-muted]">
                Amount (INR)
              </Label>
              <div className="relative">
                <span className="absolute left-3 top-2.5 text-base font-bold text-[--color-muted]">₹</span>
                <Input
                  id="amount"
                  type="number"
                  min="1"
                  step="1"
                  value={amount || ""}
                  onChange={(e) => setAmount(Number(e.target.value))}
                  className="pl-8 text-base font-semibold"
                  placeholder="Enter amount"
                />
              </div>
              <p className="text-[11px] text-[--color-muted]">
                Equivalent: <span className="font-mono text-[--color-text]">{(amount * 100).toLocaleString()} paise</span> (min. 100 paise)
              </p>
            </div>

            {/* Customer Details */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="name" className="text-xs font-medium text-[--color-muted]">
                  Name
                </Label>
                <Input
                  id="name"
                  type="text"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Full Name"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="email" className="text-xs font-medium text-[--color-muted]">
                  Email
                </Label>
                <Input
                  id="email"
                  type="email"
                  value={customerEmail}
                  onChange={(e) => setCustomerEmail(e.target.value)}
                  placeholder="Email Address"
                />
              </div>
            </div>

            {/* Description */}
            <div className="space-y-1.5">
              <Label htmlFor="desc" className="text-xs font-medium text-[--color-muted]">
                Order Description
              </Label>
              <Input
                id="desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Description"
              />
            </div>

            {/* Razorpay Standard Checkout Button */}
            <div className="pt-2">
              <RazorpayCheckoutButton
                amountInRupees={amount}
                currency={currency}
                receipt={`order_${Date.now()}`}
                prefillName={customerName}
                prefillEmail={customerEmail}
                notes={{ description }}
                onSuccess={(res) => setLastResult(res)}
                className="w-full py-3 text-base shadow-lg hover:shadow-xl transition-all"
                buttonText={`Proceed to Pay ₹${amount.toLocaleString("en-IN")}`}
              />
            </div>

            <div className="flex items-center justify-center gap-2 text-xs text-[--color-muted] pt-1">
              <Lock className="w-3.5 h-3.5 text-emerald-400" />
              <span>256-bit encrypted • HMAC SHA-256 verification</span>
            </div>
          </Card>
        </div>

        {/* Status / Audit Column */}
        <div className="md:col-span-5 space-y-6">
          {/* Verification Result Card */}
          {lastResult ? (
            <Card className="p-6 border border-emerald-500/30 bg-emerald-500/5 rounded-2xl space-y-4">
              <div className="flex items-center gap-2 text-emerald-400">
                <CheckCircle2 className="w-6 h-6 flex-shrink-0" />
                <div>
                  <h3 className="font-bold text-base text-[--color-text]">Payment Verified!</h3>
                  <p className="text-xs text-emerald-400">Cryptographic signature valid</p>
                </div>
              </div>

              <div className="bg-[--color-surface] p-4 rounded-xl border border-[--color-border] space-y-2 text-xs font-mono">
                <div className="flex justify-between border-b border-[--color-border] pb-1.5">
                  <span className="text-[--color-muted]">Status:</span>
                  <span className="text-emerald-400 font-bold">VERIFIED</span>
                </div>
                <div className="flex justify-between border-b border-[--color-border] pb-1.5">
                  <span className="text-[--color-muted]">Order ID:</span>
                  <span className="text-[--color-text] select-all">{lastResult.order_id}</span>
                </div>
                <div className="flex justify-between border-b border-[--color-border] pb-1.5">
                  <span className="text-[--color-muted]">Payment ID:</span>
                  <span className="text-[--color-text] select-all">{lastResult.payment_id}</span>
                </div>
                {lastResult.record_id && (
                  <div className="flex justify-between">
                    <span className="text-[--color-muted]">Record ID:</span>
                    <span className="text-[--color-text]">{lastResult.record_id}</span>
                  </div>
                )}
              </div>

              <Button
                variant="outline"
                size="sm"
                className="w-full text-xs"
                onClick={() => setLastResult(null)}
              >
                Clear / Test Another Payment
              </Button>
            </Card>
          ) : (
            <Card className="p-6 border border-[--color-border] bg-[--color-surface] rounded-2xl space-y-4">
              <CardTitle className="text-base font-bold flex items-center gap-2">
                <Zap className="w-4 h-4 text-amber-400" />
                Integration Architecture
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-[--color-muted]">
                This implementation executes the complete Razorpay Standard Web Checkout lifecycle:
              </CardDescription>

              <div className="space-y-3 text-xs">
                <div className="flex gap-2.5 items-start">
                  <div className="w-5 h-5 rounded-full bg-[--color-primary]/10 text-[--color-primary] flex items-center justify-center font-bold text-[11px] flex-shrink-0 mt-0.5">
                    1
                  </div>
                  <div>
                    <strong className="text-[--color-text] block">Order Creation (Server-side)</strong>
                    <span className="text-[--color-muted]">
                      POST <code className="text-[--color-text]">/api/create-order</code> calls Razorpay API with amount in paise & unique receipt.
                    </span>
                  </div>
                </div>

                <div className="flex gap-2.5 items-start">
                  <div className="w-5 h-5 rounded-full bg-[--color-primary]/10 text-[--color-primary] flex items-center justify-center font-bold text-[11px] flex-shrink-0 mt-0.5">
                    2
                  </div>
                  <div>
                    <strong className="text-[--color-text] block">Modal Checkout (Client)</strong>
                    <span className="text-[--color-muted]">
                      Razorpay Checkout Modal opens with generated <code className="text-[--color-text]">order_id</code> and collects payment securely.
                    </span>
                  </div>
                </div>

                <div className="flex gap-2.5 items-start">
                  <div className="w-5 h-5 rounded-full bg-[--color-primary]/10 text-[--color-primary] flex items-center justify-center font-bold text-[11px] flex-shrink-0 mt-0.5">
                    3
                  </div>
                  <div>
                    <strong className="text-[--color-text] block">HMAC SHA-256 Verification</strong>
                    <span className="text-[--color-muted]">
                      POST <code className="text-[--color-text]">/api/verify-payment</code> independently verifies <code className="text-[--color-text]">hmac_sha256(order_id + '|' + payment_id, secret)</code>.
                    </span>
                  </div>
                </div>
              </div>
            </Card>
          )}

          {/* Test Credentials Info Card */}
          <Card className="p-4 border border-[--color-border] bg-[--color-surface]/60 rounded-xl space-y-2 text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-[--color-text]">
              <Key className="w-3.5 h-3.5 text-blue-400" />
              <span>Razorpay Test Gateway Details</span>
            </div>
            <div className="space-y-1 font-mono text-[11px] text-[--color-muted]">
              <div>Key ID: <span className="text-[--color-text]">{import.meta.env.VITE_RAZORPAY_KEY_ID ? `${import.meta.env.VITE_RAZORPAY_KEY_ID.slice(0, 8)}...` : 'Configured via .env'}</span></div>
              <div>Currencies: <span className="text-[--color-text]">INR</span></div>
              <div>Secret: <span className="text-emerald-400">Configured in backend .env</span></div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
