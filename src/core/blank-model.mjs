// The starter model for "New model": the sample from Amped 2 — three domains (Facility, Geo and
// Employee, whose Manager and Full Time Employee classes are subclasses of Employee) and one class
// (Person) outside any domain, so it lives in the default graph. Positions are the original diagram's.

import { createModel } from './model.mjs';
import { generateDrawio } from './drawio-generator.mjs';

export const BLANK_PAGE_NAME = 'Template';

const TEMPLATE = { "domains": [ 
  { "id": "d1", "label": "Facility", "prefix": "fac:", "namespace": "urn:facility:", "layout": { "x": 10, "y": 20, "width": 390, "height": 710 } }, 
  { "id": "d2", "label": "Geo", "prefix": "geo:", "namespace": "urn:geo:", "layout": { "x": 430, "y": 20, "width": 360, "height": 370 } }, 
  { "id": "d3", "label": "Employee", "prefix": "emp:", "namespace": "urn:employee:", "layout": { "x": 430, "y": 430, "width": 370, "height": 760 } } ], "classes": [ 
  { "iri": "fac:Workplace", "prefix": "fac:", "label": "Workplace", "domainId": "d1", "subClassOf": [], "layout": { "x": 80, "y": 190, "width": 250 } }, 
  { "iri": "fac:Administrative_Office", "prefix": "fac:", "label": "Administrative Office", "domainId": "d1", "subClassOf": [ "fac:Workplace" ], "layout": { "x": 80, "y": 400, "width": 250 } }, 
  { "iri": "geo:Address", "prefix": "geo:", "label": "Address", "domainId": "d2", "subClassOf": [], "layout": { "x": 485, "y": 210, "width": 250 } }, 
  { "iri": "emp:Manager", "prefix": "emp:", "label": "Manager", "domainId": "d3", "subClassOf": [ "emp:Full_Time_Employee" ], "layout": { "x": 490, "y": 550, "width": 250 } }, 
  { "iri": "emp:Full_Time_Employee", "prefix": "emp:", "label": "Full Time Employee", "domainId": "d3", "subClassOf": [ "emp:Employee" ], "layout": { "x": 490, "y": 710, "width": 250 } }, 
  { "iri": "emp:Part_Time_Employee", "prefix": "emp:", "label": "Part Time Employee", "domainId": "d3", "subClassOf": [ "emp:Employee" ], "layout": { "x": 490, "y": 1070, "width": 250 } }, 
  { "iri": "emp:Employee", "prefix": "emp:", "label": "Employee", "domainId": "d3", "subClassOf": [ ":Person" ], "layout": { "x": 490, "y": 890, "width": 250 } }, 
  { "iri": ":Person", "prefix": ":", "label": "Person", "domainId": null, "subClassOf": [], "layout": { "x": 90, "y": 960, "width": 250 } } ], "datatypeProperties": [ 
  { "iri": "fac:record_date", "prefix": "fac:", "label": "record date", "domainIncludes": "fac:Workplace", "rangeIncludes": "xsd:date", "required": false }, 
  { "iri": "fac:is_regional_hq", "prefix": "fac:", "label": "is regional hq", "domainIncludes": "fac:Administrative_Office", "rangeIncludes": "xsd:boolean", "required": false }, 
  { "iri": "geo:record_date", "prefix": "geo:", "label": "record date", "domainIncludes": "geo:Address", "rangeIncludes": "xsd:date", "required": false }, 
  { "iri": "emp:business_title", "prefix": "emp:", "label": "business title", "domainIncludes": "emp:Manager", "rangeIncludes": "xsd:string", "required": false }, 
  { "iri": "emp:hired_date", "prefix": "emp:", "label": "hired date", "domainIncludes": "emp:Part_Time_Employee, emp:Employee", "rangeIncludes": "xsd:date", "required": false } ], "objectProperties": [ 
  { "iri": "emp:works_at", "prefix": "emp:", "label": "works at", "domainIncludes": "emp:Employee", "rangeIncludes": "fac:Administrative_Office" }, 
  { "iri": "fac:has_address", "prefix": "fac:", "label": "has address", "domainIncludes": "fac:Workplace", "rangeIncludes": "geo:Address" } ] };

export function blankModel() {
  const m = createModel();
  const copy = JSON.parse(JSON.stringify(TEMPLATE));
  m.domains = copy.domains;
  m.classes = copy.classes;
  m.datatypeProperties = copy.datatypeProperties;
  m.objectProperties = copy.objectProperties;
  return m;
}

export function blankDrawio() {
  return generateDrawio(blankModel(), BLANK_PAGE_NAME);
}
