// Rane One (MK1) glue between Mixxx and the platter core (rane-one-platter.js, loaded first), built on Mixxx's
// Components library (midi-components-0.0.js). M6 in progress: the deck buttons (M6-03), the pitch fader, strip,
// mixer, front-panel knobs, library encoders and the FX depth and beat knobs (M6-04), the pads and pad modes (M6-05)
// are mapped (the M6 plan's control table, docs/plans/2026-10-24-M6-mapping.md); nothing here sends to the
// controller (D9: no outputs, no MIDI send calls, no component has a `midi` option).

var RaneOne = {};

// Wraps a handler so it never throws into Mixxx: an exception is swallowed and logged once per handler name, at
// Warning level so it shows in Mixxx's default log. Every function Mixxx calls (init, shutdown, input handlers)
// is built with it. TODO(M7): platter handlers also need a fallback here (scratch off, play at the pitch
// fader's rate), per CLAUDE.md.
RaneOne.guard = function(name, handler) {
    const guarded = function() {
        try {
            return handler.apply(this, arguments);
        } catch (e) {
            if (!RaneOne.guard.failed[name]) {
                RaneOne.guard.failed[name] = true;
                try {
                    console.warn("RaneOne: " + name + " failed: " + e);
                } catch (ignored) {
                    // Logging is best effort; the handler still must not throw.
                }
            }
            return undefined;
        }
    };
    guarded.guarded = true;
    return guarded;
};
RaneOne.guard.failed = {};

// Messages accepted without changing any Mixxx control (the plan's `no-op (counted)` rows), by status kind, channel
// and number as the plan's table writes them: "90 ch 1 43".
RaneOne.counts = {};
RaneOne.count = function(status, control) {
    const name = (status & 0xf0).toString(16).toUpperCase() + " ch " + ((status & 0x0f) + 1) + " " + control;
    RaneOne.counts[name] = (RaneOne.counts[name] || 0) + 1;
};

RaneOne.noop = RaneOne.guard("noop", function(channel, control, value, status) {
    RaneOne.count(status, control);
});

// The One releases buttons with real note-offs (0x8n) and reports some states as 0x9n value 0 (M6-01 discovery).
RaneOne.isPress = function(status, value) {
    return (status & 0xf0) === 0x90 && value > 0;
};

// Calls fn(obj, path) for every object under root (containers, layered buttons and their layers, arrays), each
// once, parents before children.
RaneOne.forEachObject = function(root, path, fn) {
    const seen = [];
    const walk = function(obj, at) {
        if (obj === null || typeof obj !== "object" || obj === RaneOne || seen.indexOf(obj) !== -1) {
            return;
        }
        seen.push(obj);
        fn(obj, at);
        Object.keys(obj).forEach(function(key) {
            walk(obj[key], at + "." + key);
        });
    };
    walk(root, path);
};

// Wraps every component `input` (and the 14-bit `inputMSB`/`inputLSB`) under root with RaneOne.guard, named by its
// path ("deck1.cue.input"), so no input Mixxx calls can throw (CLAUDE.md). Inputs already guarded are left alone; RaneOne.shift runs it again on what it
// shifted, since a Components shift() may swap a component's input. Note: a wrapped input is no longer
// Button.prototype.input, so ComponentContainer.shift() won't zero a held Components push Button: the same-note
// containers hold only components that track their own held key.
RaneOne.guardInputs = function(root, path) {
    RaneOne.forEachObject(root, path, function(obj, at) {
        ["input", "inputMSB", "inputLSB"].forEach(function(name) {
            if (typeof obj[name] === "function" && !obj[name].guarded) {
                const raw = obj[name];
                obj[name] = RaneOne.guard(at + "." + name, function() {
                    return raw.apply(this, arguments);
                });
            }
        });
    });
};

// Releases every press still held under root (layered buttons, push buttons), as a note-off would: a hot reload or
// a controller drop must not leave a pitch bend or a censor on.
RaneOne.releaseAll = function(root, path) {
    RaneOne.forEachObject(root, path, function(obj) {
        if ((obj.held || obj.heldKey) && typeof obj.input === "function") {
            obj.input(0, obj.note, 0, 0x80, undefined);
        }
    });
};

// Shift (note 50 ch 16). Most deck buttons send their own Shift note (the One applies Shift itself) and ignore
// this; the same-note buttons (Play, the pitch bends) live in each deck's `sameNote` container, the only thing
// shifted here (the pad-mode notes are the same with Shift too, but select the same mode, so they ignore it).
// RaneOne.shifted is read by the strip (D34, M6-04).
RaneOne.shifted = false;
RaneOne.shift = {
    input: RaneOne.guard("shift.input", function(channel, control, value, status) {
        RaneOne.shifted = RaneOne.isPress(status, value);
        ["deck1", "deck2"].forEach(function(name) {
            const container = RaneOne[name] && RaneOne[name].sameNote;
            if (!container) {
                return;
            }
            if (RaneOne.shifted) {
                container.shift();
            } else {
                container.unshift();
            }
            RaneOne.guardInputs(container, name + ".sameNote");
        });
    }),
};

// The component classes need Mixxx's Components library, so they are defined at init rather than when the file
// loads (the safety tests load this file without it).
RaneOne.defineComponents = RaneOne.guard("defineComponents", function() {
    if (RaneOne.Deck) {
        return;
    }
    const Component = components.Component;
    const Button = components.Button;
    const subclass = function(Parent, methods) {
        const Class = function(options) {
            Parent.call(this, options);
        };
        Class.prototype = Object.assign(Object.create(Parent.prototype), {outConnect: false}, methods);
        Class.prototype.constructor = Class;
        return Class;
    };

    // Components' Button, but a note-off (0x8n) is a release whatever its value.
    RaneOne.Button = subclass(Button, {
        isPress: function(channel, control, value, status) {
            return RaneOne.isPress(status, value);
        },
    });

    // One physical button the One reports on two notes: `note` alone, `shiftNote` with Shift held. A press picks
    // its layer by the note; the release ends that press whichever of the two notes it comes on (03: Shift+Back
    // on note 18 is released as note 7 when Shift is let go first), with value 0 so the layer's Components see a
    // release. A release with no press is ignored.
    RaneOne.Layered = subclass(Component, {
        held: null,
        input: function(channel, control, value, status, group) {
            if (RaneOne.isPress(status, value)) {
                if (this.held) {
                    this.held.input(channel, control, 0, 0x80 | channel, group);
                }
                this.held = control === this.shiftNote ? this.shifted : control === this.note ? this.unshifted : null;
                if (this.held) {
                    this.held.input(channel, control, value, status, group);
                }
            } else if (this.held) {
                const layer = this.held;
                this.held = null;
                layer.input(channel, control, 0, status, group);
            }
        },
    });

    // Sets a Mixxx push control to 1 on press and the same control back to 0 on release, even when the key a press
    // picks has changed by then (pressKey: Shift for the pitch bends, loop_enabled for the auto loop).
    RaneOne.PushButton = subclass(Component, {
        heldKey: null,
        pressKey: function() {
            return this.inKey;
        },
        input: function(channel, control, value, status) {
            if (this.heldKey) {
                engine.setValue(this.group, this.heldKey, 0);
                this.heldKey = null;
            }
            if (RaneOne.isPress(status, value)) {
                this.heldKey = this.pressKey();
                engine.setValue(this.group, this.heldKey, 1);
            }
        },
    });

    // A pitch bend button: `rate_temp_up`/`_down`, `_small` with Shift (D31). Same note either way, so it lives in
    // the deck's sameNote container and takes shift()/unshift().
    RaneOne.BendButton = subclass(RaneOne.PushButton, {
        shift: function() {
            this.isShifted = true;
        },
        unshift: function() {
            this.isShifted = false;
        },
        pressKey: function() {
            return this.inKey + (this.isShifted ? "_small" : "");
        },
    });

    // Auto loop (note 63 on ch 5/6): with a loop on (loop_enabled), reloop_toggle ends it; else beatloop_activate
    // sets a new one at the current beatloop size (the M6 plan's row). A loop that was set and exited is not
    // re-entered: that is Shift+auto loop (reloop_toggle).
    RaneOne.AutoLoop = subclass(RaneOne.PushButton, {
        pressKey: function() {
            return engine.getValue(this.group, "loop_enabled") ? "reloop_toggle" : "beatloop_activate";
        },
    });

    // Sets inKey to `value` on press (Shift+Sync: sync_enabled 0).
    RaneOne.SetButton = subclass(Component, {
        input: function(channel, control, value, status) {
            if (RaneOne.isPress(status, value)) {
                engine.setValue(this.group, this.inKey, this.value);
            }
        },
    });

    // Shift+pad parameter: beatjump_size × factor on press, kept within Mixxx's 1/32–512 beats.
    RaneOne.BeatjumpSize = subclass(Component, {
        input: function(channel, control, value, status) {
            if (RaneOne.isPress(status, value)) {
                const size = engine.getValue(this.group, "beatjump_size") * this.factor;
                engine.setValue(this.group, "beatjump_size", Math.min(512, Math.max(1 / 32, size)));
            }
        },
    });

    // Shift+Reverse, the censor: reverseroll while held. Mixxx 2.5.6 (RateControl::slotReverseRollActivate) sets
    // reverse and slip_enabled to 1 on the press and to 0 on the release, inside the setValue; this writes back
    // the values the deck had before, so a latched Reverse (D29) or Slip survives the censor.
    RaneOne.ReverseRoll = subclass(RaneOne.PushButton, {
        input: function(channel, control, value, status) {
            const wasHeld = !!this.heldKey;
            if (RaneOne.isPress(status, value) && !wasHeld) {
                this.before = [engine.getValue(this.group, "reverse"), engine.getValue(this.group, "slip_enabled")];
            }
            RaneOne.PushButton.prototype.input.call(this, channel, control, value, status);
            if (wasHeld && !this.heldKey && this.before) {
                engine.setValue(this.group, "reverse", this.before[0]);
                engine.setValue(this.group, "slip_enabled", this.before[1]);
                this.before = null;
            }
        },
    });

    // One of a deck's eight pads. Pad modes (D30 *default*, docs/decisions.md; the M6 plan's § Control table): the
    // mode note on ch 5/6 (the same note with Shift) picks what the pads do, per deck, Hot Cue at init. Pad i is
    // note 19 + i, and 27 + i with Shift held (the One applies Shift itself: takes 27, 28).
    //   mode note  mode        pad i (notes 20–27)                          Shift + pad i (notes 28–35)
    //   0          Hot Cue     hotcue_i_activate                            hotcue_i_clear
    //   13         Saved Loop  hotcue_(i+8)_activate (second bank)          hotcue_(i+8)_clear
    //   7          Roll        beatlooproll_X_activate, X = 1/16 … 8        beatloop_X_toggle
    //   11         Sampler     [Sampler i],cue_gotoandplay (both decks)     [Sampler i],cue_gotoandstop
    //   12         Beat Jump   beatjump_1/2/4/8_backward (pads 1–4),        the same at 4× (4/8/16/32)
    //              (MK2 Stems) beatjump_1/2/4/8_forward (pads 5–8)
    // Every target is momentary: 1 on the press and the same key 0 on the release, whichever of the pad's two notes
    // the release comes on and whatever the mode is by then. A press with no target (a sampler past
    // [App],num_samplers) is counted, not a warning. The table is on the prototype, where nothing calls it but
    // input.
    RaneOne.Pad = subclass(Component, {
        held: null,
        modes: {
            0: function(group, i, shifted) {
                return [group, "hotcue_" + i + (shifted ? "_clear" : "_activate")];
            },
            13: function(group, i, shifted) {
                return [group, "hotcue_" + (i + 8) + (shifted ? "_clear" : "_activate")];
            },
            7: function(group, i, shifted) {
                const size = Math.pow(2, i - 5);
                return [group, shifted ? "beatloop_" + size + "_toggle" : "beatlooproll_" + size + "_activate"];
            },
            11: function(group, i, shifted) {
                if (engine.getValue("[App]", "num_samplers") < i) {
                    return null;
                }
                return ["[Sampler" + i + "]", shifted ? "cue_gotoandstop" : "cue_gotoandplay"];
            },
            12: function(group, i, shifted) {
                const size = Math.pow(2, (i - 1) % 4) * (shifted ? 4 : 1);
                return [group, "beatjump_" + size + (i <= 4 ? "_backward" : "_forward")];
            },
        },
        // Mixxx 2.5.6 (LoopingControl) sets slip_enabled 1 when a roll starts and 0 when the last roll ends, whatever
        // it was: after a roll's 0 this writes back the Slip the deck had before, as RaneOne.ReverseRoll does.
        slipBefore: null,
        input: function(channel, control, value, status) {
            if (this.held) {
                const held = this.held;
                const slip = this.slipBefore;
                this.held = null;
                this.slipBefore = null;
                engine.setValue(held[0], held[1], 0);
                if (slip !== null) {
                    engine.setValue(this.group, "slip_enabled", slip);
                }
            }
            if (RaneOne.isPress(status, value)) {
                const target = this.modes[this.deck.padMode.mode](this.group, this.number, control === this.number + 27);
                if (target) {
                    if (target[1].indexOf("beatlooproll_") === 0) {
                        this.slipBefore = engine.getValue(this.group, "slip_enabled");
                    }
                    this.held = target;
                    engine.setValue(target[0], target[1], 1);
                } else {
                    RaneOne.count(status, control);
                }
            }
        },
    });

    // The five pad-mode notes (D30, table at RaneOne.Pad): a press selects that mode for the deck's pads; Shift
    // doesn't matter (the One sends the same note with it, take 04).
    RaneOne.PadMode = subclass(Component, {
        mode: 0,
        input: function(channel, control, value, status) {
            if (RaneOne.isPress(status, value) && RaneOne.Pad.prototype.modes[control]) {
                this.mode = control;
            }
        },
    });

    // A message with no Mixxx control: counted (RaneOne.count).
    RaneOne.Counted = subclass(Component, {
        input: function(channel, control, value, status) {
            RaneOne.count(status, control);
        },
    });

    // Shift+Slip: the One's motor-off mode (take 25, Michael's answer 1). No Mixxx control: flips the deck's
    // motorOff for M7, and counts.
    RaneOne.MotorOffButton = subclass(RaneOne.Counted, {
        input: function(channel, control, value, status) {
            RaneOne.count(status, control);
            if (RaneOne.isPress(status, value)) {
                this.deck.motorOff = !this.deck.motorOff;
            }
        },
    });

    // A control the One reports as a reported state, not a press (the headphone cue buttons, note 27): inKey is set
    // to 1 on a note-on above 0 and to 0 on a note-on 0 or a note-off.
    RaneOne.StateButton = subclass(Component, {
        input: function(channel, control, value, status) {
            engine.setValue(this.group, this.inKey, RaneOne.isPress(status, value) ? 1 : 0);
        },
    });

    // A message stored for M7 under owner[name] (Stop Time, the torque switch), and counted; no Mixxx control.
    RaneOne.Store = subclass(RaneOne.Counted, {
        input: function(channel, control, value, status) {
            RaneOne.count(status, control);
            this.owner[this.name] = value;
        },
    });

    // A relative encoder (63/65, census 02, 03, 05): adds (value − 64) × step to each [group, key] of `targets`,
    // through setValue, kept within min..max when they are given. `shiftNumber`: the number the One sends instead
    // with Shift held (CC 1 for the library encoders), which moves by `shiftStep`.
    RaneOne.Encoder = subclass(components.Encoder, {
        input: function(channel, control, value) {
            const delta = (value - 64) * (control === this.shiftNumber ? this.shiftStep : this.step);
            const that = this;
            this.targets.forEach(function(target) {
                if (that.min === undefined) {
                    engine.setValue(target[0], target[1], delta);
                } else {
                    const now = engine.getValue(target[0], target[1]) + delta;
                    engine.setValue(target[0], target[1], Math.min(that.max, Math.max(that.min, now)));
                }
            });
        },
    });

    // One knob driving several soft-takeover Pots (the FX depth knob: `mix` of both effect units, D32).
    RaneOne.Pots = subclass(Component, {
        input: function(channel, control, value, status, group) {
            this.pots.forEach(function(pot) {
                pot.input(channel, control, value, status, group);
            });
        },
    });

    // A 14-bit control sent MSB first (pitch fader CC 9/41, take 23: CC 9 leads in every pair; strip CC 43/75,
    // take 26). An MSB alone applies (MSB << 7) + 64, within 64 steps of any LSB, so a lost LSB costs 1/256 of the
    // travel; its LSB then applies the exact value. An LSB before any MSB is the tail of a pair whose MSB came
    // before the port opened, so it is dropped. Subclasses define apply(v).
    RaneOne.FourteenBit = subclass(Component, {
        msb: null,
        inputMSB: function(channel, control, value) {
            this.msb = value;
            this.apply((value << 7) + 64);
        },
        inputLSB: function(channel, control, value) {
            if (this.msb !== null) {
                this.apply((this.msb << 7) | value);
            }
        },
    });

    // The pitch fader (D27): the motor runs at RaneOnePlatter.motorRatioFromFader(v) (0 = 0.5×, 8192 = 1×,
    // 16383 = 1.5×, census 23, 24) whatever Range says, so Mixxx's rate is set against the live rateRange and
    // rate_dir to play at that ratio: rate = rate_dir × (ratio − 1) / rateRange, clamped to ±1. No soft takeover:
    // the motor follows the fader at once. A rateRange under 0.5 can't reach the ends: logged once per deck.
    RaneOne.PitchFader = subclass(RaneOne.FourteenBit, {
        apply: function(v) {
            const ratio = RaneOnePlatter.motorRatioFromFader(v);
            const range = engine.getValue(this.group, "rateRange");
            if (ratio === null || !(range > 0)) {
                return;
            }
            if (range < 0.5 && !this.warned) {
                this.warned = true;
                console.warn("RaneOne: " + this.group + " rateRange " + range +
                    " is under the motor's 0.5: Mixxx and the platter part at the fader's ends (D27)");
            }
            const direction = engine.getValue(this.group, "rate_dir") < 0 ? -1 : 1;
            const rate = Math.min(1, Math.max(-1, direction * (ratio - 1) / range));
            engine.setValue(this.group, "rate", rate + 0);
        },
    });

    // Strip search (D34): playposition = v / 16383, only while the deck is stopped or Shift is held, so a brush of
    // the strip can't jump a playing track.
    RaneOne.Strip = subclass(RaneOne.FourteenBit, {
        apply: function(v) {
            if (!engine.getValue(this.group, "play") || RaneOne.shifted) {
                engine.setValue(this.group, "playposition", v / 16383);
            }
        },
    });

    // One deck: its rows on channel n (1/2) and n + 4 (5/6), as the M6 plan's control table gives them (Shift
    // layers: D31; library buttons: D33). Every button is press-only or momentary; push controls get their 0 on
    // the release, as Components' push Button does. Mixer rows on the deck channels belong to RaneOne.Mixer.
    RaneOne.Deck = function(n) {
        components.Deck.call(this, [n]);
        const group = "[Channel" + n + "]";
        const push = function(key, g) {
            return new RaneOne.Button({group: g || group, inKey: key});
        };
        const toggle = function(key, g) {
            return new RaneOne.Button({group: g || group, inKey: key, type: Button.prototype.types.toggle});
        };
        const layered = function(note, shiftNote, unshifted, shifted) {
            return new RaneOne.Layered({note: note, shiftNote: shiftNote, unshifted: unshifted, shifted: shifted});
        };
        this.motorOff = false;

        // Channel n. Play is a plain toggle: Shift+Play = Play (D31; Components' PlayButton would make it reverse).
        this.sameNote = new components.ComponentContainer({
            play: toggle("play"),
            bendUp: new RaneOne.BendButton({group: group, inKey: "rate_temp_up"}),
            bendDown: new RaneOne.BendButton({group: group, inKey: "rate_temp_down"}),
        });
        this.cue = layered(1, 5, new components.CueButton({group: group, outConnect: false}), push("start"));
        this.sync = layered(2, 3, new components.SyncButton({group: group, outConnect: false}),
            new RaneOne.SetButton({group: group, inKey: "sync_enabled", value: 0}));
        this.load = layered(6, 8, push("LoadSelectedTrack"), push("LoadSelectedTrack"));
        this.back = layered(7, 18, push("MoveFocusBackward", "[Library]"), toggle("show_maximized_library", "[Skin]"));
        // Range changes nothing on the motor and must not touch rateRange (D27); Shift+Range is key lock.
        this.range = layered(43, 13, new RaneOne.Counted({}), toggle("keylock"));
        // Note 16 as the reverse pad is UNVERIFIED (round 2 step 4).
        this.reverse = layered(16, 17, toggle("reverse"), new RaneOne.ReverseRoll({group: group, inKey: "reverseroll"}));
        // Library encoder (D33): CC 0, CC 1 with Shift (seen on deck 2 only; deck 1's is UNVERIFIED). Which way
        // 65 scrolls is UNVERIFIED.
        this.browse = new RaneOne.Encoder({targets: [["[Library]", "MoveVertical"]], step: 1, shiftNumber: 1, shiftStep: 10});
        this.pitch = new RaneOne.PitchFader({group: group});
        this.strip = new RaneOne.Strip({group: group});
        // Stop Time (CC 72): the One's spin-down setting, for M7.
        this.stopTime = null;
        this.stopTimeKnob = new RaneOne.Store({owner: this, name: "stopTime"});

        // Channel n + 4.
        this.slip = layered(9, 10, toggle("slip_enabled"), new RaneOne.MotorOffButton({deck: this}));
        this.padParamLeft = layered(40, 42, push("beatjump_backward"), new RaneOne.BeatjumpSize({group: group, factor: 0.5}));
        this.padParamRight = layered(41, 43, push("beatjump_forward"), new RaneOne.BeatjumpSize({group: group, factor: 2}));
        this.loopHalve = layered(52, 54, push("loop_halve"), push("loop_in"));
        this.loopDouble = layered(53, 55, push("loop_double"), push("loop_out"));
        this.autoLoop = layered(63, 65, new RaneOne.AutoLoop({group: group}), push("reloop_toggle"));
        // Pads and pad modes (D30, table at RaneOne.Pad): mode notes 0, 7, 11, 12, 13; pad i on notes 19 + i, 27 + i.
        this.padMode = new RaneOne.PadMode({});
        this.pads = new components.ComponentContainer({});
        for (let i = 1; i <= 8; i++) {
            this.pads["pad" + i] = new RaneOne.Pad({group: group, number: i, deck: this});
        }
    };
    RaneOne.Deck.prototype = Object.create(components.Deck.prototype);
    RaneOne.Deck.prototype.constructor = RaneOne.Deck;

    // The mixer (the M6 plan's control table): per channel trim, EQ, filter, headphone cue and fader, on the deck
    // channels but not a deck; the crossfader; the front-panel knobs (which of CC 35/36 is the cue mix and which
    // the level is UNVERIFIED, round 2 step 9); the torque switch stored for M7. Every knob and fader is a Pot with
    // soft takeover. The EQ bands (high/mid/low from the sweep order) and trim are UNVERIFIED (`unknown` rows).
    RaneOne.Mixer = function() {
        const pot = function(group, key) {
            return new components.Pot({group: group, inKey: key});
        };
        const channel = function(n) {
            const group = "[Channel" + n + "]";
            const eq = "[EqualizerRack1_" + group + "_Effect1]";
            return new components.ComponentContainer({
                trim: pot(group, "pregain"),
                eqHigh: pot(eq, "parameter3"),
                eqMid: pot(eq, "parameter2"),
                eqLow: pot(eq, "parameter1"),
                filter: pot("[QuickEffectRack1_" + group + "]", "super1"),
                pfl: new RaneOne.StateButton({group: group, inKey: "pfl"}),
                volume: pot(group, "volume"),
            });
        };
        this.channel1 = channel(1);
        this.channel2 = channel(2);
        this.crossfader = pot("[Master]", "crossfader");
        this.headMix = pot("[Master]", "headMix");
        this.headGain = pot("[Master]", "headGain");
        this.torque = null;
        this.torqueSwitch = new RaneOne.Store({owner: this, name: "torque"});
    };
    RaneOne.Mixer.prototype = Object.create(components.ComponentContainer.prototype);
    RaneOne.Mixer.prototype.constructor = RaneOne.Mixer;

    // The FX section (D32), shared by both decks. M6-04: the depth knob (CC 4 ch 16, `mix` of both units, soft
    // takeover) and the beat knob (CC 3 ch 16, `super1` of both units ±1/32 per tick). TODO(M6-06): the paddles,
    // FX1–6 state, Tap, and D32's rule that drops the depth 0 the One sends with each paddle-on.
    RaneOne.Fx = function() {
        const units = ["[EffectRack1_EffectUnit1]", "[EffectRack1_EffectUnit2]"];
        this.depth = new RaneOne.Pots({pots: units.map(function(unit) {
            return new components.Pot({group: unit, inKey: "mix"});
        })});
        this.beat = new RaneOne.Encoder({targets: units.map(function(unit) {
            return [unit, "super1"];
        }), step: 1 / 32, min: 0, max: 1});
    };
    RaneOne.Fx.prototype = Object.create(components.ComponentContainer.prototype);
    RaneOne.Fx.prototype.constructor = RaneOne.Fx;
});

RaneOne.containers = ["deck1", "deck2", "mixer", "fx"];

// Builds one container and guards its inputs at once, in its own guard: one that fails to build leaves the others
// built and guarded.
RaneOne.build = RaneOne.guard("build", function(name) {
    RaneOne[name] = null;
    const made = name === "mixer" ? new RaneOne.Mixer() : name === "fx" ? new RaneOne.Fx() : new RaneOne.Deck(Number(name.slice(4)));
    RaneOne.guardInputs(made, name);
    RaneOne[name] = made;
});

RaneOne.init = RaneOne.guard("init", function(id) {
    console.log("RaneOne: init " + id);
    RaneOne.defineComponents();
    RaneOne.containers.forEach(RaneOne.build);
    RaneOne.setStart();
});

// Mixxx's state at init, in its own guard (an engine that refuses it must not stop init):
// - D27: the rate range matches the motor's 1 ± 0.5×, so the pitch fader's ends reach the motor's speeds.
// - D35: the One reports its faders only at power-on (01: both channel faders at 0), not when a port opens, so the
//   channel faders start at 0 (silence) until the first CC 28 sets them; the Pot applies its first value at once.
RaneOne.setStart = RaneOne.guard("setStart", function() {
    ["[Channel1]", "[Channel2]"].forEach(function(group) {
        engine.setValue(group, "rateRange", 0.5);
        engine.setValue(group, "volume", 0);
    });
});

RaneOne.shutdown = RaneOne.guard("shutdown", function() {
    console.log("RaneOne: shutdown");
    RaneOne.containers.forEach(function(name) {
        if (RaneOne[name]) {
            RaneOne.releaseAll(RaneOne[name], name);
        }
    });
});
