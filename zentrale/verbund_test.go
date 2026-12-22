package main

import (
	"net"
	"strings"
	"testing"
)

func TestSignaturWieSpreadr(t *testing.T) {
	// Gegenprobe zu verwaltung::signatur in Spreadr (gleicher Aufbau, HMAC-SHA256).
	a := signatur("geheim", "GET", "/api/zustand", 1700000000, nil)
	if a != "48503adf8931b1f8db004734895cf9e254cb1c67b52074feaf5381e6b500b5a7" || a == signatur("geheim", "GET", "/api/zustand", 1700000001, nil) {
		t.Fatal(a)
	}
}

var (
	pc  = helfer{ID: "pc", Adresse: "10.0.0.7:50052", Immer: true, Karten: []SpreadrGeraet{{Name: "CUDA0", GesamtMiB: 16275}}}
	mac = helfer{ID: "mac", Adresse: "10.0.3.11:50052", Karten: []SpreadrGeraet{{Name: "MTL0", GesamtMiB: 18000}}}
)

func ini(t *testing.T, d datenInhalt, grund string, da ...helfer) map[string]abschnitt {
	t.Helper()
	return iniLesen(iniText(d, iniLesen(grund), da))
}

func TestIniSelbstVerteilt(t *testing.T) {
	d := datenInhalt{Modelle: []Modell{{Name: "qwen", Datei: "/m/q.gguf", Kontext: 32768, Extra: map[string]string{"tensor-split": "15,7,9"}}}}
	a := ini(t, d, "", pc, mac)["qwen"]
	// Der Mac rechnet nur mit, wo er ausdrücklich gewählt ist.
	if a["rpc"] != pc.Adresse || a["model"] != "/m/q.gguf" || a["ctx-size"] != "32768" || a["tensor-split"] != "15,7,9" {
		t.Fatal(a)
	}
	if a := ini(t, d, "")["qwen"]; a["rpc"] != "" {
		t.Fatal("ohne Rechner kein rpc", a)
	}
}

func TestIniFestVerteilt(t *testing.T) {
	m := Modell{Name: "qwen", Datei: "/q.gguf", Orte: []Ort{{serverID, "CUDA1", 25}, {"mac", "MTL0", 75}}}
	d := datenInhalt{Modelle: []Modell{m}, Endpunkte: []Endpunkt{{"standard", "qwen"}, {"chat", "qwen"}}}
	a := ini(t, d, "", pc, mac)["qwen"]
	if a["rpc"] != mac.Adresse || a["device"] != "RPC0,CUDA1" || a["tensor-split"] != "75,25" || a["alias"] != "chat,standard" {
		t.Fatal(a)
	}
	// Ohne den Mac wird das Modell nicht angeboten, statt auf zu wenig Karten zu scheitern.
	if a := ini(t, d, "", pc)["qwen"]; a != nil {
		t.Fatal(a)
	}
	d.Modelle[0].Orte = []Ort{{serverID, karteCPU, 1}}
	if a := ini(t, d, "")["qwen"]; a["device"] != "none" || a["n-gpu-layers"] != "0" || a["rpc"] != "" {
		t.Fatal(a)
	}
}

func TestIniGrundlage(t *testing.T) {
	grund := "[*]\nfit = off\n[g]\nmodel = /g.gguf\nctx-size = 4096\ntemp = 0.5\ntensor-split = 3,1\n; Notiz\n[h]\nmodel = /h.gguf\n"
	if l := ini(t, datenInhalt{}, grund); len(l) != 0 {
		t.Fatal("Unverändertes gehört nicht in verbund.ini", l)
	}
	// Ein zweiter Abschnitt ersetzt den ersten: alle Werte der Grundlage müssen mit.
	d := datenInhalt{Modelle: []Modell{{Name: "g", Kontext: 8192, Orte: []Ort{{serverID, "CUDA0", 1}}}}, Endpunkte: []Endpunkt{{"klein", "h"}}}
	l := ini(t, d, grund)
	if g := l["g"]; g["model"] != "/g.gguf" || g["temp"] != "0.5" || g["ctx-size"] != "8192" || g["device"] != "CUDA0" || g["tensor-split"] != "" {
		t.Fatal(g)
	}
	if h := l["h"]; h["model"] != "/h.gguf" || h["alias"] != "klein" {
		t.Fatal(h)
	}
	// Fehlt der gewählte Rechner, gilt die Grundlage weiter.
	d.Modelle[0].Orte = []Ort{{"mac", "MTL0", 1}}
	if g := ini(t, d, grund)["g"]; g != nil {
		t.Fatal(g)
	}
}

func TestNamenAus(t *testing.T) {
	m := namenAus("Available devices:\n  CUDA0: NVIDIA GeForce RTX 3080 (9928 MiB, 9448 MiB free)\n  CUDA1: NVIDIA GeForce RTX 5060 (7799 MiB, 7544 MiB free)\n")
	if m["NVIDIA GeForce RTX 3080"][0] != "CUDA0" || m["NVIDIA GeForce RTX 5060"][0] != "CUDA1" {
		t.Fatal(m)
	}
}

func TestOrte(t *testing.T) {
	k := []Karte{{Geraet: serverID, Karte: "CUDA0", GesamtMiB: 10000}, {Geraet: serverID, Karte: "CUDA1", GesamtMiB: 8000}}
	l := inProzent(orteAus(abschnitt{"rpc": pc.Adresse, "tensor-split": "15,7,3"}, []helfer{pc}, k))
	if len(l) != 3 || l[0].Geraet != "pc" || l[0].Anteil != 60 || l[2].Anteil != 12 {
		t.Fatal(l)
	}
	for _, schlecht := range [][]Ort{{{serverID, "CUDA7", 1}}, {{serverID, "CUDA0", 0}}, {{serverID, "CUDA0", 1}, {serverID, "CUDA0", 1}}, {{serverID, "CUDA0", 1}, {serverID, karteCPU, 1}}} {
		if ortePruefen(schlecht, k) == nil {
			t.Fatal(schlecht)
		}
	}
	if err := ortePruefen([]Ort{{serverID, "CUDA0", 2}, {serverID, "CUDA1", 1}}, k); err != nil {
		t.Fatal(err)
	}
}

func TestZielAus(t *testing.T) {
	u, n, err := zielAus("https://huggingface.co/a/b/blob/main/M-Q4_K_M.gguf")
	if err != nil || n != "M-Q4_K_M.gguf" || !strings.Contains(u.Path, "/resolve/") {
		t.Fatal(u, n, err)
	}
	for _, schlecht := range []string{"http://x/y.gguf", "https://x/../etc/passwd", "https://x/y.bin", "https://x/.gguf"} {
		if _, _, err := zielAus(schlecht); err == nil {
			t.Fatal(schlecht)
		}
	}
}

func TestHauptversion(t *testing.T) {
	if hauptversion("v11.0.0") != hauptversion("11.0.0") {
		t.Fatal("v-Präfix")
	}
}

func TestTeile(t *testing.T) {
	l := teile("Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf")
	if len(l) != 3 || l[2] != "Qwen4-35B-A3B-Q4_K_M-00003-of-00003.gguf" {
		t.Fatal(l)
	}
	if len(teile("x.gguf")) != 1 {
		t.Fatal("ungeteilt")
	}
}

func TestOeffentlich(t *testing.T) {
	for _, x := range []string{"10.0.2.16", "127.0.0.1", "192.168.1.1", "100.64.1.1", "169.254.1.1", "::1", "fd00::1"} {
		if oeffentlich(net.ParseIP(x)) {
			t.Fatal(x)
		}
	}
	if !oeffentlich(net.ParseIP("18.164.1.1")) {
		t.Fatal("öffentlich")
	}
}

func TestAbleitenFest(t *testing.T) {
	// Gleiche Werte prüft kopplung::tests in Spreadr.
	g := make([]byte, 32)
	a := make([]byte, 32)
	k := make([]byte, 32)
	for i := range g {
		g[i], a[i], k[i] = byte(i), byte(i+32), byte(i+64)
	}
	s, c := ableiten(g, a, k)
	if s != "e967bc0abd0605c9cb23bf09af60c481ed6568405131902fe641e32e07c2b9e9" || c != "705 952" {
		t.Fatal(s, c)
	}
}

func TestIniExtra(t *testing.T) {
	txt := iniText(datenInhalt{Modelle: []Modell{{Name: "m", Datei: "/x.gguf", Extra: map[string]string{"override-kv": "a=int:1", "b": "2"}}}}, nil, nil)
	if !strings.Contains(txt, "b = 2\nmodel = /x.gguf\noverride-kv = a=int:1\n") {
		t.Fatal(txt)
	}
	if extraPruefen(map[string]string{"rpc": "x"}) == nil || extraPruefen(map[string]string{"temp": "1\n[b]"}) == nil || extraPruefen(map[string]string{"log-file": "x"}) == nil || extraPruefen(map[string]string{"override-kv": "x=int:1"}) != nil {
		t.Fatal("extraPruefen")
	}
}
