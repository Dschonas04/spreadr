package main

// Endpunkte: feste Namen für Modelle. Programme fragen nach „standard“, welches Modell
// dahinter steckt, entscheidet die Zentrale.

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"time"
)

func (z *Zentrale) kenntModell(name string) bool {
	return z.grundlage()[name] != nil ||
		slices.ContainsFunc(z.daten.lesen().Modelle, func(m Modell) bool { return m.Name == name })
}

func (z *Zentrale) endpunktSetzen(w http.ResponseWriter, r *http.Request) error {
	var e Endpunkt
	if err := lesenJSON(r, &e); err != nil {
		return err
	}
	e.Name = strings.ToLower(strings.TrimSpace(e.Name))
	if !modellName.MatchString(e.Name) {
		return errors.New("Name: Kleinbuchstaben, Ziffern, Punkt und Strich")
	}
	if z.kenntModell(e.Name) {
		return errors.New("so heißt schon ein Modell")
	}
	if !z.kenntModell(e.Modell) {
		return errors.New("dieses Modell gibt es nicht")
	}
	if err := z.daten.aendern(func(d *datenInhalt) error {
		d.Endpunkte = slices.DeleteFunc(d.Endpunkte, func(x Endpunkt) bool { return x.Name == e.Name })
		d.Endpunkte = append(d.Endpunkte, e)
		slices.SortFunc(d.Endpunkte, func(a, b Endpunkt) int { return strings.Compare(a.Name, b.Name) })
		return nil
	}); err != nil {
		return err
	}
	return z.anwenden("Endpunkt "+e.Name+" zeigt auf "+e.Modell, false)
}

func (z *Zentrale) endpunktWeg(w http.ResponseWriter, r *http.Request) error {
	name := r.PathValue("name")
	if err := z.daten.aendern(func(d *datenInhalt) error {
		d.Endpunkte = slices.DeleteFunc(d.Endpunkte, func(x Endpunkt) bool { return x.Name == name })
		return nil
	}); err != nil {
		return err
	}
	return z.anwenden("Endpunkt "+name+" entfernt", false)
}

// pruefClient wartet lange: ein großes Modell muss für die Prüfung erst laden.
var pruefClient = &http.Client{Timeout: 10 * time.Minute}

// endpunktPruefen schickt eine kurze Anfrage und meldet Dauer und Tempo.
func (z *Zentrale) endpunktPruefen(name string) (map[string]any, error) {
	roh, _ := json.Marshal(map[string]any{"model": name, "max_tokens": 48,
		"messages": []map[string]string{{"role": "user", "content": "Zähle von eins bis zwanzig."}}})
	beginn := time.Now()
	a, err := pruefClient.Post(z.cfg.LlamaURL+"/v1/chat/completions", "application/json", bytes.NewReader(roh))
	if err != nil {
		return nil, errors.New("llama-server antwortet nicht")
	}
	defer a.Body.Close()
	text, _ := io.ReadAll(io.LimitReader(a.Body, 1<<20))
	var j struct {
		Model   string `json:"model"`
		Timings struct {
			Tempo float64 `json:"predicted_per_second"`
		} `json:"timings"`
		Error struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	_ = json.Unmarshal(text, &j)
	if a.StatusCode != http.StatusOK {
		if j.Error.Message == "" {
			j.Error.Message = fmt.Sprintf("Status %d", a.StatusCode)
		}
		return nil, errors.New(j.Error.Message)
	}
	return map[string]any{"modell": j.Model, "sekunden": time.Since(beginn).Seconds(), "tempo": j.Timings.Tempo}, nil
}
